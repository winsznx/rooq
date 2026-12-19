import { createHmac } from "node:crypto";
import { createWalletClient, getAddress, http, isAddress, parseAbi, type Address, type Chain, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { builderDataSuffix } from "./builder-code";
import type { Env } from "./config";
import { ServiceError } from "./errors";
import type { FaucetStore } from "./faucet-store";
import { json, readJson, type Route } from "./http";
import type { Logger } from "./log";

/**
 * A testnet faucet: one claim of the collateral token, plus a little gas when the wallet has almost none, so a new tester
 * can shield and trade without hunting for a second faucet. It pays from a hot wallet that holds nothing but faucet
 * funds. One claim per address and per client per cooldown; sends run one at a time so the wallet's nonces never collide.
 */
export interface FaucetConfig {
  readonly privateKey: Hex;
  readonly token: Address;
  /** Base units of `token` per claim. */
  readonly amount: bigint;
  readonly gasWei: bigint;
  /** Gas is sent only to wallets holding less than this. */
  readonly gasBelowWei: bigint;
  readonly cooldownSeconds: number;
}

const KEY = /^0x[0-9a-fA-F]{64}$/;
const UNITS = /^\d+$/;

function units(env: Env, name: string, fallback: bigint): bigint {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  if (!UNITS.test(raw)) throw new Error(`${name} must be a whole number of base units`);
  return BigInt(raw);
}

/** Unset FAUCET_PRIVATE_KEY means no faucet. */
export function parseFaucetConfig(env: Env, defaultToken: Address): FaucetConfig | null {
  const privateKey = env.FAUCET_PRIVATE_KEY?.trim();
  if (!privateKey) return null;
  if (!KEY.test(privateKey)) throw new Error("FAUCET_PRIVATE_KEY must be a 32-byte hex key");
  const token = env.FAUCET_TOKEN?.trim() || defaultToken;
  if (!isAddress(token)) throw new Error("FAUCET_TOKEN must be an address");
  const cooldownSeconds = Number(env.FAUCET_COOLDOWN_S ?? 86_400);
  if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 60) throw new Error("FAUCET_COOLDOWN_S must be a whole number of seconds, at least 60");
  return {
    privateKey: privateKey as Hex,
    token: getAddress(token),
    amount: units(env, "FAUCET_USDG_AMOUNT", 500_000_000n),
    gasWei: units(env, "FAUCET_GAS_WEI", 3_000_000_000_000_000n),
    gasBelowWei: units(env, "FAUCET_GAS_BELOW_WEI", 1_000_000_000_000_000n),
    cooldownSeconds,
  };
}

/** What the faucet needs from the chain. Tests swap it; the service reads and sends through viem. */
export interface FaucetChain {
  readonly faucet: Address;
  hasCode(address: Address): Promise<boolean>;
  ethBalance(address: Address): Promise<bigint>;
  tokenBalance(owner: Address): Promise<bigint>;
  /** Each resolves once the transfer is mined and succeeded. */
  sendEth(to: Address, value: bigint): Promise<Hex>;
  sendToken(to: Address, amount: bigint): Promise<Hex>;
}

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"]);
const RECEIPT_TIMEOUT_MS = 90_000;

export function viemFaucetChain(client: PublicClient, chain: Chain, rpcUrl: string, config: FaucetConfig): FaucetChain {
  const account = privateKeyToAccount(config.privateKey);
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl, { timeout: 15_000, retryCount: 1 }) });
  const dataSuffix = builderDataSuffix(chain.id);
  const mined = async (hash: Hex): Promise<Hex> => {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    if (receipt.status !== "success") throw new ServiceError(502, "REVERTED_UNKNOWN", "The faucet transfer reverted.", true);
    return hash;
  };
  return {
    faucet: account.address,
    hasCode: async (address) => ((await client.getCode({ address })) ?? "0x") !== "0x",
    ethBalance: (address) => client.getBalance({ address }),
    tokenBalance: (owner) => client.readContract({ address: config.token, abi: ERC20, functionName: "balanceOf", args: [owner] }),
    sendEth: async (to, value) => mined(await wallet.sendTransaction({ to, value, data: dataSuffix })),
    sendToken: async (to, amount) => mined(await wallet.writeContract({ address: config.token, abi: ERC20, functionName: "transfer", args: [to, amount], dataSuffix })),
  };
}

export type FaucetRefusal = "BAD_ADDRESS" | "COOLDOWN" | "FAUCET_EMPTY";

const REFUSALS: Record<FaucetRefusal, string> = {
  BAD_ADDRESS: "Send a wallet address. Contract addresses can't claim.",
  COOLDOWN: "This wallet or network already claimed recently.",
  FAUCET_EMPTY: "The faucet is out of funds right now. It's refilled daily.",
};

export interface FaucetDeps {
  readonly config: FaucetConfig;
  readonly store: FaucetStore;
  readonly chain: FaucetChain;
  readonly log: Logger;
  readonly now?: () => number;
}

const BODY_MAX_BYTES = 1024;

export function faucetRoutes(d: FaucetDeps): Route[] {
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  const { config, store, chain } = d;
  const clientHash = (client: string): string => createHmac("sha256", config.privateKey).update(client).digest("hex");
  const refuse = (reason: FaucetRefusal, status: number, extra: Record<string, unknown> = {}): never => {
    throw new ServiceError(status, "INVALID_REQUEST", REFUSALS[reason], reason === "FAUCET_EMPTY", { reason, ...extra });
  };

  // One claim at a time: the cooldown check and the sends share a nonce sequence and a balance.
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work, work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const claim = async (to: Address, client: string): Promise<Response> => {
    const t = now();
    store.prune(t - config.cooldownSeconds);
    const hash = clientHash(client);
    const last = store.lastClaimAt(to.toLowerCase(), hash);
    if (last !== null && t - last < config.cooldownSeconds) {
      const nextClaimAt = last + config.cooldownSeconds;
      return refuse("COOLDOWN", 429, { retryAfter: nextClaimAt - t, nextClaimAt });
    }
    if (await chain.hasCode(to)) return refuse("BAD_ADDRESS", 422);
    const [stock, recipientEth] = await Promise.all([chain.tokenBalance(chain.faucet), chain.ethBalance(to)]);
    if (stock < config.amount) return refuse("FAUCET_EMPTY", 503);
    const needsGas = config.gasWei > 0n && recipientEth < config.gasBelowWei;
    if (needsGas && (await chain.ethBalance(chain.faucet)) < config.gasWei * 2n) return refuse("FAUCET_EMPTY", 503);

    const gasTx = needsGas ? await chain.sendEth(to, config.gasWei) : null;
    const tx = await chain.sendToken(to, config.amount);
    store.record(to.toLowerCase(), hash, tx, t);
    d.log.info("faucet_claim", { amount: config.amount.toString(), gas: needsGas });
    return json({ tx, gasTx, amount: config.amount.toString(), gasWei: needsGas ? config.gasWei.toString() : "0", nextClaimAt: t + config.cooldownSeconds });
  };

  return [
    {
      method: "POST",
      pattern: "/v1/faucet",
      perMinute: 10,
      handler: async ({ req, client }) => {
        const body = await readJson(req, BODY_MAX_BYTES);
        const raw = typeof body.address === "string" ? body.address.trim() : "";
        if (!isAddress(raw, { strict: false })) return refuse("BAD_ADDRESS", 400);
        return serial(() => claim(getAddress(raw), client ?? "unknown"));
      },
    },
  ];
}
