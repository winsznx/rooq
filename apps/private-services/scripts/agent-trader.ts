/**
 * A headless agent that trades a private perp on Rooq testnet: it reads the public read API, decides, shields from its
 * own address, opens through the relayer and closes. No browser and no operator keys.
 *
 *   bun run scripts/agent-trader.ts --network bnb --dry-run      everything up to the proof, nothing sent
 *   bun run scripts/agent-trader.ts --network bnb                 open, hold, close
 *   bun run scripts/agent-trader.ts --network bnb --open-only     open and leave it
 *   bun run scripts/agent-trader.ts --network bnb --close         close whatever this agent has open
 *   bun run scripts/agent-trader.ts --network bnb --address       print the agent's public address and balances
 *
 * Options: --market <id> --size <decimal> --leverage <x> --hold <seconds> --slippage-bps <n>
 *
 * --decide offrouter hands the decision to OffRouter's private inference (--model, default locksley-27b) instead of the
 * fixed rule. The model sees only public marks and funding; its key comes from the Keychain (service rooq-offrouter-key).
 * --decide hybrid: locksley-27b reads the market (--read-model), deepseek-v4.1-flash decides (--model); both receipts printed.
 * --stub-decision '<json>' feeds a model answer without calling OffRouter, for a dry run before the key exists.
 *
 * The agent's EOA key lives in the macOS Keychain (service rooq-agent-<network>), made on first use and never printed.
 * Its shielded seed is derived from that key, so the Keychain entry is the whole backup.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { CHAINS, type EnvironmentId } from "@rooq/config";
import { fromBytes, initCrypto, mod } from "@rooq/private-sdk";
import { concat, createPublicClient, createWalletClient, defineChain, erc20Abi, formatEther, http, keccak256, toBytes, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { runAgent, fixedDecision, type Decide } from "../src/lib/agent-run";
import { hybridDecision, HYBRID_DECIDE_MODEL, HYBRID_READ_MODEL, offrouterDecision, readModelDecision, toTradeDecision, OFFROUTER_DEFAULT_MODEL, type DecisionLimits, type OffRouterCall } from "../src/lib/offrouter-decision";
import { AgentWallet, readPoolKeys } from "../src/lib/agent-wallet";
import { Provers } from "../src/lib/provers";
import { tickerForFeed } from "../src/lib/market-names";

interface NetworkProfile {
  readonly env: EnvironmentId;
  readonly api: string;
  readonly defaultMarket: bigint | null;
}

const NETWORKS: Record<string, NetworkProfile> = {
  bnb: { env: "bnb-testnet", api: "https://bnb-api.rooq.trade", defaultMarket: 1n },
  robinhood: { env: "testnet", api: "https://api.rooq.trade", defaultMarket: null },
};

interface Deployment {
  readonly pool: Address;
  readonly deploymentId: string;
  readonly asset: Address;
  readonly perpMarketIds: readonly (string | number)[];
  readonly perpSymbols?: readonly string[];
}

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function decimal(text: string, decimals: number): bigint {
  const [whole = "0", frac = ""] = text.split(".");
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(frac) || frac.length > decimals) throw new Error(`not a decimal with up to ${decimals} places: ${text}`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

const networkName = option("network") ?? "bnb";
const profile = NETWORKS[networkName];
if (!profile) throw new Error(`--network must be one of ${Object.keys(NETWORKS).join(", ")}`);
const chainConfig = CHAINS[profile.env];
const service = `rooq-agent-${networkName}`;

/** Reads the key from the Keychain, creating it on first use. The key goes in on stdin, never on a command line. */
function agentKey(): Hex {
  const found = spawnSync("security", ["find-generic-password", "-s", service, "-a", "eoa", "-w"], { encoding: "utf8" });
  if (found.status === 0) return found.stdout.trim() as Hex;
  const key = generatePrivateKey();
  const added = spawnSync("security", ["-i"], { input: `add-generic-password -s ${service} -a eoa -l "Rooq agent (${networkName} testnet)" -w ${key}\n`, encoding: "utf8" });
  if (added.status !== 0) throw new Error(`could not store the agent key in the Keychain: ${added.stderr.trim()}`);
  const check = spawnSync("security", ["find-generic-password", "-s", service, "-a", "eoa", "-w"], { encoding: "utf8" });
  if (check.status !== 0 || check.stdout.trim() !== key) throw new Error("the agent key did not read back from the Keychain");
  console.log(`made a new agent key and stored it in the Keychain as ${service}`);
  return key;
}

/** Two domain-separated Keccak halves reduced into the field, the same construction the web app uses for its seeds. */
function seedFromKey(key: Hex): bigint {
  const domain = toBytes("rooq/agent-wallet/v1/seed");
  const secret = toBytes(key);
  const left = keccak256(concat([domain, secret, new Uint8Array([0])]), "bytes");
  const right = keccak256(concat([domain, secret, new Uint8Array([1])]), "bytes");
  return mod(fromBytes(concat([left, right])));
}

const deployment = JSON.parse(readFileSync(new URL(`../../../contracts/deployments/privacy-${chainConfig.chainId}.json`, import.meta.url), "utf8")) as Deployment;
const rpcUrl = process.env.RPC_URL ?? chainConfig.rpcUrls[0]!;
const chain = defineChain({ id: chainConfig.chainId, name: chainConfig.name, nativeCurrency: chainConfig.nativeCurrency, rpcUrls: { default: { http: [rpcUrl] } } });
const client = createPublicClient({ chain, transport: http(rpcUrl) });
const key = agentKey();
const account = privateKeyToAccount(key);
const eoa = createWalletClient({ account, chain, transport: http(rpcUrl) });
const decimals = await client.readContract({ address: deployment.asset, abi: erc20Abi, functionName: "decimals" });
const gas = await client.getBalance({ address: account.address });
const collateralSymbol = await client.readContract({ address: deployment.asset, abi: erc20Abi, functionName: "symbol" });

console.log(`agent address ${account.address} on ${chainConfig.name}`);
console.log(`gas ${formatEther(gas)} ${chainConfig.nativeCurrency.symbol}`);
if (flag("address")) process.exit(0);

const dryRun = flag("dry-run");
if (!dryRun && gas === 0n) {
  console.log(`the agent has no ${chainConfig.nativeCurrency.symbol} for gas; send some to ${account.address} first, or use --dry-run`);
  process.exit(1);
}

const symbols = new Map(deployment.perpMarketIds.map((id, i) => [BigInt(id), deployment.perpSymbols?.[i] ?? `market ${id}`]));
// Markets created after deployment (BNB's stock perps, Robinhood's BTC/ETH/sMAG7) aren't in the deployment file. Their
// feed id names the ticker, so the models see "TSLA" rather than "market 100".
try {
  const listed = (await (await fetch(`${profile.api}/v1/markets`, { signal: AbortSignal.timeout(15_000) })).json()) as { markets: { market: string; feedId: string }[] };
  for (const m of listed.markets) {
    const ticker = tickerForFeed(m.feedId);
    if (!symbols.has(BigInt(m.market)) && ticker) symbols.set(BigInt(m.market), ticker);
  }
} catch (error) {
  console.log(`  market names not read (${error instanceof Error ? error.message : String(error)}); created markets show by id`);
}
const market = option("market") !== undefined ? BigInt(option("market")!) : profile.defaultMarket;
if (market === null && !flag("close") && !["offrouter", "hybrid"].includes(option("decide") ?? "")) throw new Error(`--market is required on ${networkName}`);

await initCrypto();
const provers = new Provers(Number(process.env.PROVER_THREADS ?? 4));
const log = (line: string): void => console.log(line);
const wallet = new AgentWallet({
  seed: seedFromKey(key), deploymentId: BigInt(deployment.deploymentId), pool: deployment.pool, collateral: deployment.asset, endpoints: { read: profile.api, relay: profile.api },
  provers, keys: await readPoolKeys(client, deployment.pool), client, eoa, dryRun, log,
});

/** Reads OffRouter's key from the Keychain. It goes straight into the request header and is never printed. */
function offrouterKey(): string {
  const found = spawnSync("security", ["find-generic-password", "-s", "rooq-offrouter-key", "-w"], { encoding: "utf8" });
  if (found.status !== 0 || !found.stdout.trim()) {
    throw new Error('no OffRouter key in the Keychain. Add it with: security add-generic-password -U -s rooq-offrouter-key -a "$USER" -w');
  }
  return found.stdout.trim();
}

const symbolOf = (id: bigint): string => symbols.get(id) ?? `market ${id}`;
const limits: DecisionLimits = {
  minNotional: decimal(option("min-notional") ?? "15", decimals),
  maxNotional: decimal(option("max-notional") ?? "60", decimals),
  minLeverage: 1,
  maxLeverage: Number(option("max-leverage") ?? "3"),
};
const showCall = (call: OffRouterCall): void => {
  log(`  model ${call.model} answered: ${JSON.stringify(call.decision)}`);
  for (const id of call.receiptIds) log(`  receipt ${id}  check it at https://offrouter.org/proof or GET https://offrouter.org/v1/private/receipts/${id}`);
  if (call.receiptIds.length === 0) log("  (no receipt header on this answer)");
};

function chooseDecide(): Decide {
  const how = option("decide") ?? "fixed";
  if (how === "fixed") return fixedDecision(market ?? 0n, decimal(option("size") ?? "0.05", 18), BigInt(Math.round(Number(option("leverage") ?? "2") * 10)));
  if (how === "hybrid") {
    return hybridDecision({
      apiKey: offrouterKey(), readModel: option("read-model") ?? HYBRID_READ_MODEL, decideModel: option("model") ?? HYBRID_DECIDE_MODEL,
      limits, symbolOf, collateral: collateralSymbol, collateralDecimals: decimals, onCall: showCall,
      onRead: (r) => {
        log(`  ${r.model} read the market:`);
        for (const line of r.summary.split("\n").filter(Boolean)) log(`    ${line}`);
        for (const id of r.receiptIds) log(`  receipt ${id}  check it at https://offrouter.org/proof or GET https://offrouter.org/v1/private/receipts/${id}`);
      },
      onGuard: (g) => log(`  read guard (Agent Wormhole): ${g.decision}, ${g.charsScanned} chars scanned${g.findings.length ? `, findings ${g.findings.map((f) => `${f.code}/${f.severity}`).join(" ")}` : ", no findings"}`),
    });
  }
  if (how !== "offrouter") throw new Error(`--decide must be fixed, offrouter or hybrid, not ${how}`);
  const stub = option("stub-decision");
  if (stub !== undefined) {
    return async (markets) => {
      const d = readModelDecision(JSON.parse(stub));
      showCall({ model: "stub (no OffRouter call)", receiptIds: [], receiptUrl: null, raw: stub, decision: d });
      return toTradeDecision(d, markets, symbolOf, limits);
    };
  }
  return offrouterDecision({ apiKey: offrouterKey(), model: option("model") ?? OFFROUTER_DEFAULT_MODEL, limits, symbolOf, collateral: collateralSymbol, collateralDecimals: decimals, onCall: showCall });
}

try {
  const result = await runAgent({
    wallet,
    decide: chooseDecide(),
    mode: flag("close") ? "close" : flag("open-only") ? "open-only" : "round-trip",
    shieldAmount: decimal(option("shield") ?? "50", decimals),
    faucetAmount: decimal(option("faucet") ?? "100", decimals),
    collateralDecimals: decimals,
    symbolOf,
    txUrl: (hash) => (chainConfig.explorerUrl ? `${chainConfig.explorerUrl}/tx/${hash}` : null),
    holdSeconds: Number(option("hold") ?? "30"),
    slippageBps: BigInt(option("slippage-bps") ?? "50"),
    log,
  });
  if (result.txs.length > 0) {
    console.log(`transactions (${collateralSymbol} collateral):`);
    for (const t of result.txs) console.log(`  ${t.label.padEnd(8)} ${t.hash}`);
  }
} finally {
  await provers.destroyAll();
}
process.exit(0);
