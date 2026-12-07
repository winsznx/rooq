/**
 * The agent demo's steps in order, shared by the testnet script and the local test. Every line it logs is meant to be
 * readable on a screen recording, so it says what happened and what the chain can see.
 */
import type { Hex } from "viem";
import { requiredMargin, waitFor, type AgentWallet, type MarketView, type TradeDecision } from "./agent-wallet";
import { sleep } from "./chain";

const WAD = 10n ** 18n;

/** Where a trade decision comes from. The default is a fixed rule; a model-backed one plugs in here. */
export type Decide = (markets: readonly MarketView[]) => Promise<TradeDecision>;

export interface AgentRunOptions {
  readonly wallet: AgentWallet;
  readonly decide: Decide;
  readonly mode: "round-trip" | "open-only" | "close";
  /** Collateral units the agent shields when its private balance can't cover the margin. */
  readonly shieldAmount: bigint;
  /** Collateral units below which the agent asks the token's faucet for more. */
  readonly faucetAmount: bigint;
  readonly collateralDecimals: number;
  readonly symbolOf: (market: bigint) => string;
  readonly txUrl: (hash: Hex) => string | null;
  readonly holdSeconds: number;
  readonly slippageBps: bigint;
  readonly log: (line: string) => void;
}

export interface AgentRunResult {
  readonly decision: TradeDecision | null;
  readonly txs: readonly { readonly label: string; readonly hash: Hex }[];
  readonly entry: bigint | null;
  readonly takerOut: bigint | null;
}

const fixed = (value: bigint, decimals: number, places = 2): string => {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const frac = ((abs % unit) * 10n ** BigInt(places)) / unit;
  return `${neg ? "-" : ""}${abs / unit}.${frac.toString().padStart(places, "0")}`;
};

/** A fixed rule for the default agent: the given market, long, at a size and leverage the maker always quotes. */
export function fixedDecision(market: bigint, size: bigint, leverageX10: bigint): Decide {
  return async (markets) => {
    const m = markets.find((x) => BigInt(x.market) === market);
    if (!m || m.mark === null || !m.markFresh) throw new Error(`market ${market} has no fresh mark`);
    const mark = BigInt(m.mark);
    const scale = BigInt(m.scale);
    const notional = (size * mark) / WAD / scale;
    const atLeverage = (notional * 10n) / leverageX10;
    const floor = requiredMargin(m, size, mark);
    const margin = ((atLeverage > floor ? atLeverage : floor) * 105n) / 100n;
    return { market, isShort: false, size, margin, reason: `fixed rule: long market ${market} at about ${leverageX10 / 10n}x` };
  };
}

export async function runAgent(o: AgentRunOptions): Promise<AgentRunResult> {
  const w = o.wallet;
  const txs: { label: string; hash: Hex }[] = [];
  const record = (label: string, hash: Hex | null): void => {
    if (!hash) return;
    txs.push({ label, hash });
    o.log(`  ${label}: ${o.txUrl(hash) ?? hash}`);
  };
  const usd = (v: bigint): string => fixed(v, o.collateralDecimals);

  if (o.mode === "close") {
    o.log("step 1  find this agent's open positions");
    const open = await w.openPositions();
    if (open.length === 0) {
      o.log("  none open");
      return { decision: null, txs, entry: null, takerOut: null };
    }
    let takerOut: bigint | null = null;
    for (const p of open) {
      o.log(`step 2  close ${o.symbolOf(p.held.pair.market)} (one-time address ${p.payoutIndex})`);
      const c = await w.close(p.payout);
      record("close", c.tx);
      takerOut = c.takerOut;
      o.log(`  paid back privately: ${usd(c.takerOut)}`);
    }
    return { decision: null, txs, entry: null, takerOut };
  }

  o.log("step 1  read markets from the public read API");
  const markets = await w.markets();
  for (const m of markets) if (m.mark !== null) o.log(`  ${o.symbolOf(BigInt(m.market)).padEnd(6)} mark ${fixed(BigInt(m.mark), 18)}${m.markFresh ? "" : " (stale)"}`);

  o.log("step 2  decide");
  const decision = await o.decide(markets);
  o.log(`  ${decision.isShort ? "short" : "long"} ${fixed(decision.size, 18, 4)} ${o.symbolOf(decision.market)}, margin ${usd(decision.margin)}`);
  o.log(`  why: ${decision.reason}`);

  o.log("step 3  check balances");
  let privateBal = await w.privateBalance();
  let publicBal = await w.publicBalance();
  o.log(`  public ${usd(publicBal)}, private ${usd(privateBal)}`);
  if (privateBal < decision.margin) {
    if (publicBal < o.shieldAmount) {
      o.log("  public balance is short; asking the test token's faucet");
      record("faucet", await w.faucet(o.faucetAmount));
      publicBal = await w.publicBalance();
    }
    o.log(`step 4  shield ${usd(o.shieldAmount)} from the agent's own address`);
    const s = await w.shield(o.shieldAmount);
    record("approve", s.approve);
    record("shield", s.shield);
    if (s.shield) {
      o.log("  waiting for the deposit to enter the private tree");
      await w.settled();
      await waitFor("the shielded note to show up", async () => (await w.privateBalance()) >= decision.margin, 300_000, 3_000);
    }
    privateBal = await w.privateBalance();
    o.log(`  private balance now ${usd(privateBal)}`);
  } else {
    o.log("step 4  private balance already covers the margin, no shield needed");
  }
  if (privateBal < decision.margin) {
    o.log("  (dry run) stopping before the lock: there is no private note to prove from yet");
    return { decision, txs, entry: null, takerOut: null };
  }

  o.log("step 5  open: a taker lock through the relayer, matched by the coordinator");
  const lock = await w.open(decision, o.slippageBps, 3_600n);
  if (!lock.jobId) return { decision, txs, entry: null, takerOut: null };
  record("lock", await w.waitJob(lock.jobId));
  const held = await waitFor("the coordinator to match the lock", () => w.pairFor(lock.payout), 600_000, 4_000);
  o.log(`  matched. entry ${fixed(held.pair.entry, 18)}, size ${fixed(held.pair.size, 18, 4)}, margin ${usd(held.pair.takerMargin)}`);
  o.log("  on chain: a proof and a commitment. Not on chain: side, size, entry, margin, liquidation price");

  if (o.mode === "open-only") return { decision, txs, entry: held.pair.entry, takerOut: null };

  if (o.holdSeconds > 0) {
    o.log(`step 6  hold for ${o.holdSeconds}s`);
    await sleep(o.holdSeconds * 1000);
  }
  o.log("step 7  close at the mark less the committed spread");
  await w.settled();
  const c = await w.close(lock.payout);
  record("close", c.tx);
  o.log(`  paid back privately: ${usd(c.takerOut)} to a one-time address only this agent can spend`);
  o.log("done. Public: the shield amount, two relayed proofs and their gas. Private: the trade.");
  return { decision, txs, entry: held.pair.entry, takerOut: c.takerOut };
}
