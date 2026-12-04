/**
 * Funds the maker's shielded wallet on testnet from the deployer's USDG and prints MAKER_TERMS for the current prices.
 * Keys come from the environment only.
 *
 *   DEPLOYER_KEY=... MAKER_SEED=... bun run scripts/seed-maker.ts
 *   ROOQ_ENV=elysium-testnet NOTE_USDG=1000000000 MAX_NOTIONAL_USD=300 ...   funds the Elysium maker with test USDC
 *   ROOQ_ENV=bnb-testnet ...                                                  the same on BNB Chain testnet
 */
import { readFileSync } from "node:fs";
import { CHAINS, type EnvironmentId } from "@rooq/config";
import { depositDerivation, depositOpening, deriveKeys, initCrypto, noteInner, toHex32 } from "@rooq/private-sdk";
import { createPublicClient, createWalletClient, defineChain, erc20Abi, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ENV_ID = process.env.ROOQ_ENV ?? "testnet";
if (!Object.hasOwn(CHAINS, ENV_ID)) throw new Error(`Unknown ROOQ_ENV "${ENV_ID}"`);
const CHAIN_CONFIG = CHAINS[ENV_ID as EnvironmentId];
const RPC_URL = process.env.RPC_URL ?? CHAIN_CONFIG.rpcUrls[0]!;
const CHAIN_ID = CHAIN_CONFIG.chainId;
const NOTE_USDG = BigInt(process.env.NOTE_USDG ?? "100000000");
/** Each deposit index makes a distinct note; a later top-up must start after the ones already used. */
const START_K = Number(process.env.START_K ?? 0);
const SPREAD_BPS = 20;
const CLOSE_SPREAD_BPS = 30;
const LOCKS_PER_MARKET = 1;
const MAX_NOTIONAL_USD = BigInt(process.env.MAX_NOTIONAL_USD ?? "160");

interface Deployment {
  readonly pool: Address;
  readonly deploymentId: string;
  readonly asset: Address;
  readonly perpFeeds: readonly Address[];
  readonly perpMarketIds: readonly (string | number)[];
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const deployment = JSON.parse(readFileSync(new URL(`../../../contracts/deployments/privacy-${CHAIN_ID}.json`, import.meta.url), "utf8")) as Deployment;
const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_CONFIG.name,
  nativeCurrency: CHAIN_CONFIG.nativeCurrency,
  rpcUrls: { default: { http: [RPC_URL] } },
});
const client = createPublicClient({ chain, transport: http(RPC_URL) });
const account = privateKeyToAccount(required("DEPLOYER_KEY") as Hex);
const wallet = createWalletClient({ account, chain, transport: http(RPC_URL) });
const poolAbi = parseAbi(["function shield(address asset, uint256 amount, bytes32 noteInner)"]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);

async function confirmed(hash: Hex, label: string): Promise<void> {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} reverted`);
  console.log(`${label} ${hash}`);
}

await initCrypto();
const seed = BigInt(required("MAKER_SEED"));
const owner = deriveKeys(seed).owner;
// Same derivation the services' Wallet scans with, bound to this deployment (audit finding on passkey deposit reuse).
const derivation = depositDerivation(2, BigInt(deployment.deploymentId));
const count = Number(process.env.NOTE_COUNT ?? deployment.perpFeeds.length);

await confirmed(await wallet.writeContract({ address: deployment.asset, abi: erc20Abi, functionName: "approve", args: [deployment.pool, NOTE_USDG * BigInt(count)] }), "approve");
for (let k = START_K; k < START_K + count; k++) {
  const { rho, blind } = depositOpening(seed, k, derivation);
  await confirmed(await wallet.writeContract({ address: deployment.pool, abi: poolAbi, functionName: "shield", args: [deployment.asset, NOTE_USDG, toHex32(noteInner(owner, rho, blind)) as Hex] }), `shield ${k}`);
}

const terms: string[] = [];
for (const [i, feed] of deployment.perpFeeds.entries()) {
  const [, answer] = await client.readContract({ address: feed, abi: feedAbi, functionName: "latestRoundData" });
  const maxSize = (MAX_NOTIONAL_USD * 10n ** 26n) / answer;
  terms.push(`${deployment.perpMarketIds[i]}:${SPREAD_BPS}:${maxSize}:${CLOSE_SPREAD_BPS}:${NOTE_USDG}:${LOCKS_PER_MARKET}`);
}
console.log(`MAKER_TERMS=${terms.join(",")}`);
