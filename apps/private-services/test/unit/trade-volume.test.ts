import { beforeAll, describe, expect, test } from "bun:test";
import {
  ACTOR_TAKER, addressOf, deriveKeys, initCrypto, KeyRing, LOCK_CT_LEN, lockCommitment, lockWitness, makerTerms, MerkleTree, mulGenerator, noteCommitment, noteInner, openLock, openPair, openPairWitness, ownerNullifier,
  PAIR_CT_LEN, pairCommitment, recNullifier, RECORD_LOCK, RECORD_PAIR, swapTerms, takerTerms, toHex32, updateWitness,
  type LockTerms, type PairRecord,
} from "@rooq/private-sdk";
import { numberToHex, type Hex } from "viem";
import { parseWindow } from "../../src/lib/analytics-series";
import { VolumeBook, volumeNetworks, volumeReport } from "../../src/lib/analytics-volume";
import { createLogger } from "../../src/lib/log";
import { tradesOf, volumeBuckets, type PairVersion, type VolumeInput } from "../../src/lib/trade-volume";
import { marketLabel, takeVolumeToken, VolumeSource, volumeRoutes, type VolumeSnapshot } from "../../src/lib/volume-source";

const log = createLogger("volume-test");
const E18 = 10n ** 18n;
const tx = (n: number): Hex => numberToHex(n, { size: 32 });
const px = (usd: string): bigint => BigInt(Math.round(Number(usd) * 1e6)) * 10n ** 12n;

const NONE: VolumeInput = { pairs: [], ends: [], swaps: [], marks: [], poolTxs: new Set(), spentIn: () => undefined, spotAsset: () => undefined };
const pair = (nf: number, size: string, entry: string, at: number): PairVersion => ({ market: 1n, size: px(size), entry: px(entry), nullifier: tx(nf), tx: tx(at), block: BigInt(at) });
const closed = (nf: number, mark: string, at: number, kind: "closed" | "liquidated" = "closed") =>
  ({ nullifier: tx(nf), kind, market: 1n, mark: px(mark), mode: 0n, block: BigInt(at), tx: tx(at) });
const usd = (input: Partial<VolumeInput>) => tradesOf({ ...NONE, ...input }).map((t) => [t.kind, t.usd6 === null ? null : Number(t.usd6) / 1e6]);

describe("what counts as a trade", () => {
  test("the known BNB round trips: an open at entry and a close at the mark, once each", () => {
    // #given 0.2 long, 0.3 short and 0.5 long #then each side is size times its own price, never doubled for the maker
    const pairs = [pair(1, "0.2", "526.78", 10), pair(2, "0.3", "523.7", 20), pair(3, "0.5", "508.12", 30)];
    expect(usd({ pairs, ends: [closed(1, "523.09", 12), closed(2, "523.76", 22), closed(3, "507.11", 32)] })).toEqual([
      ["open", 105.356], ["close", 104.618], ["open", 157.11], ["close", 157.128], ["open", 254.06], ["close", 253.555],
    ]);
  });

  test("funding and margin changes rewrite a position without trading; a partial close counts only what it closed", () => {
    const pairs = [pair(1, "2", "100", 10), pair(2, "2", "100", 20), pair(3, "0.5", "100", 30)];
    const spentIn = (nf: Hex) => ({ [tx(1)]: { block: 20n, tx: tx(20) }, [tx(2)]: { block: 30n, tx: tx(30) } })[nf];
    const marks = [{ market: 1n, mark: px("101"), block: 15n }, { market: 1n, mark: px("110"), block: 28n }, { market: 1n, mark: px("150"), block: 31n }];
    expect(usd({ pairs, spentIn, marks })).toEqual([["open", 200], ["reduce", 165]]);
  });

  test("a liquidation counts at its mark, a dead-oracle close at entry, and a position no key opens as unpriced", () => {
    const pairs = [pair(1, "1", "100", 10), pair(2, "1", "100", 11)];
    expect(usd({ pairs, ends: [closed(1, "60", 12, "liquidated"), closed(2, "0", 13), closed(9, "70", 14)] }).slice(2)).toEqual([["liquidation", 60], ["close", 100], ["close", null]]);
  });

  test("a filled swap counts by what went in; a waiting or expired order doesn't", () => {
    const order = (nf: number, asset: bigint, amount: bigint) => ({ pool: 1n, asset, amount, nullifier: tx(nf) });
    const spentIn = (nf: Hex) => ({ [tx(1)]: { block: 20n, tx: tx(20) }, [tx(2)]: { block: 21n, tx: tx(21) }, [tx(3)]: { block: 22n, tx: tx(22) } })[nf];
    const swaps = [order(1, 5n, 25_000_000n), order(2, 6n, 2n * E18), order(3, 5n, 99_000_000n), order(4, 5n, 99_000_000n)];
    const spotAsset = (a: bigint) => (a === 5n ? { decimals: 6, market: "collateral" as const } : { decimals: 18, market: 1n });
    expect(usd({ swaps, spentIn, spotAsset, marks: [{ market: 1n, mark: px("400"), block: 5n }], poolTxs: new Set([tx(20), tx(21)]) })).toEqual([["swap", 25], ["swap", 800]]);
  });

  test("a trade whose block time isn't known is pending, never in a total", () => {
    const trades = tradesOf({ ...NONE, pairs: [pair(1, "1", "100", 10), pair(2, "1", "50", 11), pair(3, "1", "70", 12)] });
    const { buckets, pending } = volumeBuckets(trades, (b) => (b === 12n ? undefined : 1_800_000_000));
    expect([buckets.map((b) => [b.usd, b.trades]), pending]).toEqual([[[150, 2]], 1]);
  });
});

/** Everything below goes through the SDK's real encryption and the same decryption a risk worker runs. */
describe("from encrypted records", () => {
  const DEPLOYMENT = 77n;
  const RISK = [123_456n, 654_321n] as const;
  const COLLATERAL = 0xc0n;
  const TOKEN = 0x7e57n;
  const NOW = 1_800_000_000n;
  const address = (id: bigint) => numberToHex(id, { size: 20 });

  interface Row { leafIndex: number; kind: number; commitment: bigint; ciphertext: bigint[]; block: bigint; tx: Hex }

  function scene() {
    const tree = new MerkleTree();
    const records: Row[] = [];
    const consumed = new Map<Hex, { block: bigint; tx: Hex }>();
    const riskKeys = [mulGenerator(RISK[0]), mulGenerator(RISK[1])] as const;
    const [coordinator, feeTo] = [mulGenerator(99n), addressOf(deriveKeys(5n))];
    let seed = 1_000n;
    const add = (kind: number, commitment: Hex | bigint, parts: readonly (readonly Hex[])[], block: number): number => {
      const leafIndex = tree.insert(BigInt(commitment));
      records.push({ leafIndex, kind, commitment: BigInt(commitment), ciphertext: parts.flat().map(BigInt), block: BigInt(block), tx: tx(block) });
      return leafIndex;
    };
    const lock = (terms: LockTerms, asset: bigint, amount: bigint, block: number) => {
      const keys = deriveKeys(seed++);
      const inner = noteInner(keys.owner, 3n, 4n);
      const commitment = noteCommitment(DEPLOYMENT, asset, amount, inner);
      const leafIndex = tree.insert(commitment);
      const w = lockWitness({
        keys, deployment: DEPLOYMENT, tree, asset, inputs: [{ leafIndex, asset, value: amount, rho: 3n, blind: 4n, commitment, nullifier: ownerNullifier(keys.nk, commitment) }],
        amount, terms, expiry: NOW + 900n, asOf: NOW, coordinator, riskKeys, payout: addressOf(keys), view: keys.pk,
      });
      const p = w.publicInputs;
      return { record: w.record, leafIndex: add(RECORD_LOCK, p.lockCommitment, [p.ownerCt, p.coordinatorCt, ...p.riskCt], block), keys };
    };
    const spend = (nf: bigint, block: number) => consumed.set(toHex32(nf), { block: BigInt(block), tx: tx(block) });
    return { tree, records, consumed, riskKeys, feeTo, lock, add, spend };
  }

  function sourceOver(s: ReturnType<typeof scene>, ends: unknown[], spotTx: number, times: Map<bigint, number>, reads: { blocks: number }) {
    const ring = new KeyRing([RISK[0]]);
    const lockCache = new Map(s.records.filter((r) => r.kind === RECORD_LOCK).map((r) => [r.commitment, ring.open((sk) => openLock(r.ciphertext.slice(2 * LOCK_CT_LEN, 3 * LOCK_CT_LEN), sk, DEPLOYMENT, r.commitment))]));
    const pairCache = new Map(s.records.filter((r) => r.kind === RECORD_PAIR).map((r) => [r.commitment, ring.open((sk) => openPair(r.ciphertext.slice(2 * PAIR_CT_LEN, 3 * PAIR_CT_LEN), sk, DEPLOYMENT, r.commitment))]));
    const names: Record<string, [string, number]> = { [address(COLLATERAL)]: ["tUSDC", 6], [address(TOKEN)]: ["TSLA", 18] };
    const ctx = {
      log,
      chain: {
        chain: { id: 97 }, asset: address(COLLATERAL), oracle: address(1n), markets: [{ id: 1n, feedId: tx(1) }], spotPools: [{ id: 1n, token0: COLLATERAL, token1: TOKEN }],
        client: {
          getBlock: ({ blockNumber }: { blockNumber: bigint }) => { reads.blocks++; return Promise.resolve({ timestamp: BigInt(times.get(blockNumber) ?? Number(NOW)) }); },
          readContract: ({ address: a, functionName }: { address: string; functionName: string }) => {
            if (functionName === "feedConfig") return Promise.resolve({ asset: address(TOKEN) });
            const [symbol, decimals] = names[a.toLowerCase()]!;
            return Promise.resolve(functionName === "symbol" ? symbol : decimals);
          },
        },
      },
      ledger: { generation: 0, records: s.records, ends, funding: [{ market: 1n, mark: px("400"), block: 1n }], spotUpdates: [{ pool: 1n, tx: tx(spotTx), block: BigInt(spotTx) }], consumption: (nf: Hex) => s.consumed.get(nf) },
    };
    return new VolumeSource(ctx as never, { pair: (c) => pairCache.get(c), lock: (c) => lockCache.get(c) });
  }

  let snapshots: { before: VolumeSnapshot; after: VolumeSnapshot; blockReads: number };
  beforeAll(async () => {
    await initCrypto();
    const s = scene();
    const taker = s.lock(takerTerms(1n, false, 2n * E18, px("500")), COLLATERAL, 900_000_000n, 10);
    const maker = s.lock(makerTerms(1n, 0n, 10n * E18, 30n), COLLATERAL, 1_000_000_000n, 11);
    const opened = openPairWitness({
      taker, maker, makerMargin: 500_000_000n, deployment: DEPLOYMENT, tree: s.tree, mark: px("400"), asOf: NOW, imrWad: E18 / 2n, scale: 10n ** 12n, riskKeys: s.riskKeys, fundingIndex: 1n << 128n,
      limits: { feeBps: 6n, feeTo: s.feeTo, head: 0n, state: { longOi: 0n, shortOi: 0n, insurance: 0n, badDebt: 0n, bondUsed: 0n, blind: 0n }, oiPending: 0n, maxOiUsd: 10n ** 24n, maxPairSize: 10n * E18, maxCloseSpread: 100n },
    });
    for (const l of [taker, maker]) s.spend(recNullifier(lockCommitment(DEPLOYMENT, l.record), l.record.recNonce), 20);
    const pairLeaf = s.add(RECORD_PAIR, opened.publicInputs.pairCommitment, opened.publicInputs.pairCt, 20);
    const nullifier = (p: PairRecord) => recNullifier(pairCommitment(DEPLOYMENT, p), p.recNonce);
    const reduced = updateWitness({
      pair: opened.record, leafIndex: pairLeaf, deployment: DEPLOYMENT, tree: s.tree, update: { actor: ACTOR_TAKER, add: 0n, remove: 0n, reduce: E18 / 2n }, sk: taker.keys.sk, noteOwner: taker.keys,
      mark: px("400"), imrWad: E18 / 2n, mmrWad: (E18 * 35n) / 100n, scale: 10n ** 12n, feeBps: 6n, fundingIndex: 1n << 128n, riskKeys: s.riskKeys, feeTo: s.feeTo, asOf: NOW + 1_200n,
    });
    s.spend(nullifier(opened.record), 30);
    s.add(RECORD_PAIR, reduced.publicInputs.pairCommitment, reduced.publicInputs.pairCt, 30);
    s.spend(nullifier(reduced.record), 40);
    const swap = s.lock(swapTerms(1n, 1n), TOKEN, E18 / 4n, 41);
    s.spend(recNullifier(lockCommitment(DEPLOYMENT, swap.record), swap.record.recNonce), 50);
    const reads = { blocks: 0 };
    const source = sourceOver(s, [{ nullifier: toHex32(nullifier(reduced.record)), kind: "closed", market: 1n, mark: px("420"), mode: 0n, block: 40n, tx: tx(40) }], 50, new Map(), reads);
    const before = source.snapshot();
    await source.tick();
    snapshots = { before, after: source.snapshot(), blockReads: reads.blocks };
  });

  test("a position opened, partly closed and closed, plus a swap, come out at their true sizes", () => {
    const byKind = Object.fromEntries(snapshots.after.buckets.map((b) => [b.kind, b.usd]));
    expect(byKind).toEqual({ open: 800, reduce: 200, close: 630, swap: 100 });
    expect([snapshots.after.pending, snapshots.after.unreadable]).toEqual([0, 0]);
    expect(snapshots.after.markets).toEqual([{ venue: "perps", id: 1, label: "TSLA" }, { venue: "spot", id: 1, label: "tUSDC/TSLA" }]);
  });

  test("before block times are read the totals are empty and say so", () => {
    expect(snapshots.before.buckets).toEqual([]);
    expect(snapshots.before.pending).toBeGreaterThan(0);
    expect(snapshots.blockReads).toBe(4);
  });
});

describe("who can read it", () => {
  const source = { snapshot: (): VolumeSnapshot => ({ chainId: 97, buckets: [], markets: [], pending: 0, unreadable: 0 }) };
  const token = "v".repeat(64);

  test("no token, a short token or a reachable address means no route", () => {
    expect([volumeRoutes(source, null, "127.0.0.1", log).length, volumeRoutes(source, token, "172.18.0.1", log).length, volumeRoutes(source, token, "127.0.0.1", log).length]).toEqual([0, 0, 1]);
    const env: Record<string, string | undefined> = { VOLUME_API_TOKEN: "short" };
    expect([takeVolumeToken(env, log), "VOLUME_API_TOKEN" in env]).toEqual([null, false]);
  });

  test("the route refuses a missing or wrong token", async () => {
    const route = volumeRoutes(source, token, "127.0.0.1", log)[0]!;
    const call = (header?: string) => Promise.resolve().then(() => route.handler({ req: new Request("http://x/", header ? { headers: { authorization: header } } : {}), url: new URL("http://x/"), params: {} }));
    await expect(call()).rejects.toMatchObject({ statusCode: 401 });
    await expect(call(`Bearer ${"w".repeat(64)}`)).rejects.toMatchObject({ statusCode: 401 });
    expect((await call(`Bearer ${token}`)).status).toBe(200);
  });
});

describe("the admin report", () => {
  const NOW = 1_800_000_000;
  const w = parseWindow(new URL("http://x/?range=7d"), NOW);
  const bucket = (ago: number, usd_: number, venue: "perps" | "spot" = "perps") => ({ start: Math.floor((NOW - ago) / 300) * 300, venue, kind: "open" as const, market: 1, usd: usd_, trades: 1, unpriced: 0 });
  const snapshot = (buckets: VolumeSnapshot["buckets"], pending = 0): VolumeSnapshot => ({ chainId: 97, buckets, markets: [{ venue: "perps", id: 1, label: "BNB" }], pending, unreadable: 0 });

  test("last hour, last day, range and all time add up across networks", () => {
    const r = volumeReport([{ name: "BNB Chain", snapshot: snapshot([bucket(600, 10), bucket(7_200, 20), bucket(3 * 86_400, 40), bucket(40 * 86_400, 80)]) }, { name: "Robinhood Chain", snapshot: snapshot([bucket(600, 1, "spot")]) }], w);
    expect([r.totals, r.split, r.complete]).toEqual([{ lastHourUsd: 11, last24hUsd: 31, inRangeUsd: 71, allTimeUsd: 151 }, { perpsUsd: 70, spotUsd: 1 }, true]);
    const total = (points: { v: number }[]) => points.reduce((s, p) => s + p.v, 0);
    expect([total(r.hourly.perps), total(r.daily.perps), total(r.daily.spot), r.daily.perps.length === r.daily.spot.length]).toEqual([70, 150, 1, true]);
  });

  test("an unreachable network is unavailable, not zero, and the totals say they're partial", async () => {
    const asked: string[] = [];
    const book = new VolumeBook([{ name: "BNB Chain", urls: ["a", "b"] }, { name: "Elysium", urls: ["c"] }], "v".repeat(64), log, (url) => {
      asked.push(url);
      return url === "b" ? Promise.resolve(snapshot([bucket(600, 10)])) : Promise.reject(new Error("refused"));
    });
    const r = await book.report(w);
    expect(asked.sort()).toEqual(["a", "b", "c"]);
    expect(r.networks.map((n) => [n.network, n.state, n.totals?.allTimeUsd ?? null])).toEqual([["BNB Chain", "ok", 10], ["Elysium", "unavailable", null]]);
    expect(r.complete).toBe(false);
  });

  test("a network still backfilling is marked indexing", () => {
    const r = volumeReport([{ name: "BNB Chain", snapshot: snapshot([bucket(600, 10)], 3) }], w);
    expect([r.networks[0]!.state, r.complete]).toEqual(["indexing", false]);
  });

  test("VOLUME_SOURCES takes loopback workers only, and defaults to this stack's own", () => {
    expect(volumeNetworks({}, "BNB").map((n) => n.name)).toEqual(["BNB"]);
    expect(volumeNetworks({ VOLUME_SOURCES: "BNB Chain=http://127.0.0.1:8914|http://127.0.0.1:8915" }, "x")).toEqual([{ name: "BNB Chain", urls: ["http://127.0.0.1:8914", "http://127.0.0.1:8915"] }]);
    expect(() => volumeNetworks({ VOLUME_SOURCES: "BNB Chain=https://example.com" }, "x")).toThrow("VOLUME_SOURCES");
  });

  test("reference tokens read as their market", () => {
    expect(["mBNB-REF", "msMAG7-REF", "WETH", "TSLA"].map(marketLabel)).toEqual(["BNB", "sMAG7", "ETH", "TSLA"]);
  });
});
