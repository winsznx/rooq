/**
 * The agent demo's round trip on a local stack with real UltraHonk proofs: the agent mints test collateral, shields from
 * its own anvil address, opens a perp through the relayer, gets matched by the local maker and closes.
 *
 *   pnpm --filter @rooq/private-services test:agent
 *
 * Anvil's public test keys and synthetic seeds only.
 */
import { tmpdir } from "node:os";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { initCrypto } from "@rooq/private-sdk";
import { parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { fixedDecision, runAgent } from "../src/lib/agent-run";
import { AgentWallet, readPoolKeys, waitFor } from "../src/lib/agent-wallet";
import { PORTS, REPO_ROOT } from "../src/lib/config";
import { anvilKey, isListening, LOCAL_RPC_PORT, LOCAL_SCALARS, LocalStack, localClients, shieldDeposits } from "../src/lib/localstack";
import { Provers } from "../src/lib/provers";
import { loadPoolAbi } from "../src/lib/chain";

const USD = 1_000_000n;
const WAD = 10n ** 18n;
const SCRATCH = `${tmpdir()}/rooq-agent-test-${process.pid}`;
const FORGE_OUT = process.env.FORGE_OUT ?? `${tmpdir()}/rooq-private-services-forge/out`;
const CIRCUITS = `${SCRATCH}/circuits`;
mkdirSync(CIRCUITS, { recursive: true });
for (const f of readdirSync(`${REPO_ROOT}zk/circuits/target`)) copyFileSync(`${REPO_ROOT}zk/circuits/target/${f}`, `${CIRCUITS}/${f}`);
process.env.CIRCUITS_DIR = CIRCUITS;

if (await isListening(LOCAL_RPC_PORT)) {
  console.error(`port ${LOCAL_RPC_PORT} is in use; another local run is active`);
  process.exit(2);
}

const stack = new LocalStack({
  logDir: `${SCRATCH}/logs`, forgeOut: FORGE_OUT, deploymentFile: `${REPO_ROOT}contracts/deployments/privacy-e2e-agent-test.json`, inheritLogs: false, pollMs: 200, proverThreads: 2, circuitsDir: CIRCUITS,
  serviceEnv: { "risk-a": { RISK_STAGGER_S: "0" }, "risk-b": { RISK_STAGGER_S: "6" } },
});
const provers = new Provers(2);
const agentKey = anvilKey(8);
const mintAbi = parseAbi(["function mintTo(address,uint256)"]);
let passed = false;

try {
  await initCrypto();
  console.log(`logs: ${SCRATCH}/logs`);
  await stack.startAnvil();
  const d = await stack.deploy();
  const c = localClients();
  await shieldDeposits(c, stack.keys.deployer, stack.keys.maker, d.pool, d.asset, loadPoolAbi(FORGE_OUT), LOCAL_SCALARS.maker, 0, Array.from({ length: 4 }, () => 1_000n * USD));
  stack.startAll();
  const agentAddress = privateKeyToAccount(agentKey).address;
  const hash = await c.wallet(stack.keys.deployer).writeContract({ address: d.asset, abi: mintAbi, functionName: "mintTo", args: [agentAddress, 200n * USD], chain: foundry });
  await c.client.waitForTransactionReceipt({ hash });
  await waitFor("the maker to post its locks", async () => {
    const h = (await fetch(`http://127.0.0.1:${PORTS.maker}/health`).then((r) => r.json()).catch(() => null)) as { liveLocks?: number } | null;
    return (h?.liveLocks ?? 0) >= 1;
  }, 240_000);

  const local = `http://127.0.0.1:${PORTS.readApi}`;
  const wallet = new AgentWallet({
    seed: 0xa9e47n, deploymentId: d.deploymentId, pool: d.pool, collateral: d.asset, endpoints: { read: local, relay: `http://127.0.0.1:${PORTS.relayer}` },
    provers, keys: await readPoolKeys(c.client, d.pool), client: c.client, eoa: c.wallet(agentKey), dryRun: false, log: (line) => console.log(line),
  });
  const result = await runAgent({
    wallet, decide: fixedDecision(1n, WAD / 2n, 20n), mode: "round-trip", shieldAmount: 100n * USD, faucetAmount: 100n * USD, collateralDecimals: 6,
    symbolOf: (id) => `market ${id}`, txUrl: () => null, holdSeconds: 2, slippageBps: 50n, log: (line) => console.log(line),
  });
  const labels = result.txs.map((t) => t.label);
  for (const want of ["approve", "shield", "lock", "close"]) if (!labels.includes(want)) throw new Error(`missing ${want} transaction; got ${labels.join(", ")}`);
  if (result.entry === null || result.takerOut === null || result.takerOut <= 0n) throw new Error("the round trip did not open and close");
  const after = await wallet.privateBalance();
  if (after <= 0n) throw new Error("the agent has no private balance after the close");
  console.log(`agent round trip passed: entry ${result.entry}, paid back ${result.takerOut}, private balance ${after}`);
  passed = true;
} catch (error) {
  console.error("agent run failed:", error instanceof Error ? error.message : error);
} finally {
  await provers.destroyAll().catch((error: unknown) => console.warn(`prover shutdown: ${String(error)}`));
  await stack.stopAll();
  process.exit(passed ? 0 : 1);
}
