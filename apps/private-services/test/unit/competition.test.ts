import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  competitionStatement, deriveKeys, initCrypto, MerkleTree, noteCommitment, noteInner, outputRho, ownerTag, pairCommitment, Prover,
  recNullifier, tradeReceipt, tradeReceiptWitness, type CompiledCircuit, type Disclosure, type PairRecord, type TradeReceipt,
} from "@rooq/private-sdk";
import { readFileSync } from "node:fs";
import { competitionRoutes, parseCompetitionConfig, scoreOf, standings, type CompetitionConfig } from "../../src/lib/competition";
import { CompetitionStore } from "../../src/lib/competition-store";
import { createLogger } from "../../src/lib/log";
import type { Route } from "../../src/lib/http";
import { toServiceError } from "../../src/lib/errors";

const CIRCUIT = new URL("../../../../zk/circuits/target/trade_receipt.json", import.meta.url).pathname;
const DEPLOYMENT = 31337n;
const WAD = 10n ** 18n;
const USDG = 1_000_000n;
const SHOW: Disclosure = { market: false, side: false, size: false, entry: false, margin: true, pnl: false, returnOnMargin: true };
const START = 1_800_000_000;

let prover: Prover;
let config: CompetitionConfig;

beforeAll(async () => {
  await initCrypto();
  prover = await Prover.create(JSON.parse(readFileSync(CIRCUIT, "utf8")) as CompiledCircuit, 1);
  config = parseCompetitionConfig(JSON.stringify({
    id: "round-1", title: "Round 1", startsAt: new Date(START * 1000).toISOString(), endsAt: new Date((START + 7 * 86400) * 1000).toISOString(),
    chains: [{ chainId: 31337, name: "Local", deploymentId: DEPLOYMENT.toString(), pool: "0x00000000000000000000000000000000000000aa", rpcUrl: "http://127.0.0.1:1", minLeaf: 2, minMargin: (10n * USDG).toString() }],
  }))!;
}, 120_000);

afterAll(async () => {
  await prover.destroy();
});

/** A closed long: `margin` in, `payout` out, the position at leaf `at` and its payout two leaves later. */
function closed(seed: bigint, margin: bigint, payout: bigint, at = 3) {
  const taker = deriveKeys(seed);
  const maker = deriveKeys(seed + 1000n);
  const pair: PairRecord = {
    market: 1n, asset: 0xa0n, isShort: 0n, size: 4n * WAD, entry: 250n * WAD, fundingIndex: 1n << 128n, closeSpread: 30n, fundingDebt: 0n,
    debtByTaker: 0n, lastReduce: 0n, updatedAt: 1_700_000_000n, takerMargin: margin, makerMargin: 2n * margin, takerAuth: taker.auth,
    takerX: taker.pk.x, takerY: taker.pk.y, makerAuth: maker.auth, makerX: maker.pk.x, makerY: maker.pk.y, recNonce: seed, blind: seed + 1n,
  };
  const cm = pairCommitment(DEPLOYMENT, pair);
  const nf = recNullifier(cm, pair.recNonce);
  const payoutCm = noteCommitment(DEPLOYMENT, pair.asset, payout, noteInner(ownerTag({ auth: taker.auth, pk: taker.pk }), outputRho(nf, 0n, 0), 9n));
  const tree = new MerkleTree();
  for (let i = 0; i < at + 4; i++) tree.insert(i === at ? cm : i === at + 2 ? payoutCm : BigInt(5000 + i));
  return { tree, position: { pair, pairLeafIndex: at, sk: taker.sk, payout: { value: payout, blind: 9n, leafIndex: at + 2 } } };
}

async function receiptFor(handle: string, c: ReturnType<typeof closed>, disclosure = SHOW, minLeaf = 2): Promise<TradeReceipt> {
  const w = tradeReceiptWitness({ deployment: DEPLOYMENT, position: c.position, tree: c.tree, disclosure, statement: competitionStatement("round-1", handle), minLeaf });
  const p = await prover.prove(w.inputs);
  return tradeReceipt(31337, DEPLOYMENT, p.proof, p.publicInputs);
}

function server(roots: readonly bigint[], now = START + 3600) {
  const store = new CompetitionStore(":memory:");
  const routes = competitionRoutes({
    config, store, log: createLogger("competition-test"), circuitPath: CIRCUIT, now: () => now,
    rootKnown: (_c, root) => Promise.resolve(roots.includes(root)),
    verifyProof: (proof, publicInputs) => prover.verify({ proof, publicInputs: [...publicInputs] }),
  }, null);
  const route = (method: string, pattern: string): Route => routes.find((r) => r.method === method && r.pattern === pattern)!;
  const enter = async (body: unknown): Promise<{ status: number; reason: string | null; body: Record<string, unknown> }> => {
    const req = new Request("http://x/v1/competition/round-1/entries", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    try {
      const res = await route("POST", "/v1/competition/round-1/entries").handler({ req, url: new URL(req.url), params: {} });
      return { status: res.status, reason: null, body: (await res.json()) as Record<string, unknown> };
    } catch (error) {
      const e = toServiceError(error);
      return { status: e.statusCode, reason: (e.details as { reason?: string } | undefined)?.reason ?? e.reasonCode, body: {} };
    }
  };
  const board = async () => (await (await route("GET", "/v1/competition/round-1/leaderboard").handler({ req: new Request("http://x"), url: new URL("http://x"), params: {} })).json()) as { standings: { handle: string; bestReturnBps: number; trades: number }[] };
  return { enter, board };
}

describe("competition entries", () => {
  test("accepts a proven trade, refuses it a second time, and ranks entrants by their best trade", async () => {
    // #given alice with a +30% and a +5% trade and bob with a -12% trade
    const a1 = closed(11n, 100n * USDG, 130n * USDG);
    const a2 = closed(12n, 50n * USDG, 52_500_000n);
    const b1 = closed(13n, 100n * USDG, 88n * USDG);
    const [ra1, ra2, rb1] = await Promise.all([receiptFor("Alice", a1), receiptFor("@alice", a2), receiptFor("bob", b1)]);
    const s = server([a1.tree.root(), a2.tree.root(), b1.tree.root()]);
    // #when they enter, and alice tries her best trade again
    const results = [await s.enter({ handle: "Alice", receipt: ra1 }), await s.enter({ handle: "alice", receipt: ra2 }), await s.enter({ handle: "bob", receipt: rb1 }), await s.enter({ handle: "alice", receipt: ra1 })];
    // #then three are entered, the repeat is refused, and alice leads on her best trade with two trades counted
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 409]);
    expect(results[3]!.reason).toBe("ALREADY_ENTERED");
    expect((await s.board()).standings).toEqual([
      expect.objectContaining({ handle: "alice", bestReturnBps: 3000, trades: 2 }),
      expect.objectContaining({ handle: "bob", bestReturnBps: -1200, trades: 1 }),
    ]);
  }, 240_000);

  test("refuses a receipt made for another handle, one that hides the margin, a dust trade, and one from before the window", async () => {
    const c = closed(21n, 100n * USDG, 130n * USDG);
    const dust = closed(22n, 5n * USDG, 6n * USDG);
    const early = closed(23n, 100n * USDG, 130n * USDG, 0);
    const s = server([c.tree.root(), dust.tree.root(), early.tree.root()]);
    const results = [
      await s.enter({ handle: "mallory", receipt: await receiptFor("alice", c) }),
      await s.enter({ handle: "alice", receipt: await receiptFor("alice", c, { ...SHOW, margin: false }) }),
      await s.enter({ handle: "alice", receipt: await receiptFor("alice", dust) }),
      await s.enter({ handle: "alice", receipt: await receiptFor("alice", early, SHOW, 0) }),
    ];
    expect(results.map((r) => r.reason)).toEqual(["WRONG_STATEMENT", "MARGIN_HIDDEN", "MARGIN_TOO_SMALL", "OUTSIDE_WINDOW"]);
  }, 240_000);

  test("refuses entries before the start and after the end, and bad handles", async () => {
    const early = server([], START - 10);
    const late = server([], START + 8 * 86400);
    const open = server([]);
    expect([(await early.enter({ handle: "a", receipt: {} })).reason, (await late.enter({ handle: "a", receipt: {} })).reason, (await open.enter({ handle: "not a handle!", receipt: {} })).status])
      .toEqual(["NOT_STARTED", "CLOSED", 400]);
  });
});

describe("standings", () => {
  const e = (handle: string, returnBps: number, createdAt: number) => ({ receiptNf: `${handle}${createdAt}${returnBps}`, competition: "c", handle, chainId: 1, returnBps, margin: "1", pnl: null, market: null, receipt: "{}", createdAt });
  const many = (handle: string, returns: number[], from = 0) => returns.map((r, i) => e(handle, r, from + i));

  test("breaks a tie by who entered first", () => {
    // #given two entrants with identical records
    const entries = [...many("late", [500, 500, 500], 20), ...many("early", [500, 500, 500], 10)];
    // #when ranked / #then the first to enter leads
    expect(standings(entries).map((s) => s.handle)).toEqual(["early", "late"]);
  });

  test("ranks a steady record over many trades above one lucky trade", () => {
    // #given one +100% trade against ten +30% trades
    const entries = [...many("lucky", [10_000, 0, 0]), ...many("steady", Array(10).fill(3_000))];
    // #then the steady trader leads
    expect(standings(entries)[0]!.handle).toBe("steady");
  });

  test("caps a single huge return", () => {
    // #given a +900% trade
    // #then it counts as +100%, shrunk over 1 + 3 trades
    expect(scoreOf([90_000])).toBe(2_500);
  });

  test("keeps entrants below the trade minimum under every eligible one", () => {
    // #given a two-trade entrant with big wins and a three-trade entrant with small ones
    const entries = [...many("two", [10_000, 10_000]), ...many("three", [100, 100, 100])];
    // #then the eligible entrant ranks first
    expect(standings(entries).map((s) => [s.handle, s.eligible])).toEqual([["three", true], ["two", false]]);
  });

  test("counts wins, trades and the plain average", () => {
    // #given two wins and one loss
    const [s] = standings(many("a", [2_000, -1_000, 500]));
    // #then the record is reported as entered
    expect([s!.trades, s!.wins, s!.avgReturnBps, s!.bestReturnBps, s!.scoreBps]).toEqual([3, 2, 500, 2_000, 250]);
  });

  test("losing entries added under a handle with ten better ones don't change its score", () => {
    // #given ten winning entries, then three losses entered under the same handle
    const wins = Array.from({ length: 10 }, () => 2_000);
    const before = standings(many("a", wins))[0]!;
    const after = standings(many("a", [...wins, -3_341, -2_021, -2_242]))[0]!;
    // #then the score and average are unchanged, and every entry is still counted as entered
    expect([after.scoreBps, after.avgReturnBps]).toEqual([before.scoreBps, before.avgReturnBps]);
    expect([after.trades, after.wins]).toEqual([13, 10]);
  });
});

describe("COMPETITION_CONFIG", () => {
  test("is optional and refuses a bad config", () => {
    expect(parseCompetitionConfig(undefined)).toBeNull();
    expect(() => parseCompetitionConfig(JSON.stringify({ id: "Bad Id", title: "x", startsAt: "2026-12-07T00:00:00Z", endsAt: "2026-12-14T00:00:00Z", chains: [] }))).toThrow();
  });

  const chain = { chainId: 97, name: "BNB", deploymentId: "1", pool: `0x${"1".repeat(40)}`, rpcUrl: "http://x", minLeaf: 0, minMargin: 0 };
  const base = { id: "round-1", title: "Round 1", startsAt: "2026-12-07T13:00:00Z", endsAt: "2026-12-14T13:00:00Z", chains: [chain] };

  test("keeps the round's X post link", () => {
    expect(parseCompetitionConfig(JSON.stringify({ ...base, postUrl: "https://x.com/rooqtrade/status/2129900734720176628" }))?.postUrl).toBe("https://x.com/rooqtrade/status/2129900734720176628");
  });

  test("treats a missing post link as none", () => {
    expect(parseCompetitionConfig(JSON.stringify(base))?.postUrl).toBeNull();
  });

  test("refuses a post link that isn't an X status", () => {
    expect(() => parseCompetitionConfig(JSON.stringify({ ...base, postUrl: "https://evil.example/rooqtrade/status/1" }))).toThrow();
  });
});
