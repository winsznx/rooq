import { describe, expect, it } from "vitest";
import { CHAIN_CACHE_SCHEMA, cacheKey, isSnapshot, progressMark } from "../lib/private/chain-cache";
import { FoldedRatios } from "../lib/private/folded-ratios";

const key = cacheKey(97, 123n, 2);
const valid = () => ({
  schema: CHAIN_CACHE_SCHEMA, key, reorgs: 0, records: [], recordsFrom: 0, deposits: [], depositsFrom: 0, treeLayers: null, logsFrom: null,
  spent: new Map(), exits: new Map(), ends: new Map(), unshields: [], funding: new Map(), folded: { ratios: new Map(), next: new Map(), stamps: new Map() },
});

describe("chain data stored on the device", () => {
  it("is keyed by chain, deployment and record version", () => {
    // #given the same deployment on two record versions and two chains
    // #then each gets its own snapshot, so a redeploy never reads old data
    expect(new Set([cacheKey(97, 123n, 2), cacheKey(97, 123n, 1), cacheKey(46630, 123n, 2), cacheKey(97, 124n, 2)]).size).toBe(4);
  });

  it("accepts a well-formed snapshot for its own key", () => {
    expect(isSnapshot(valid(), key)).toBe(true);
  });

  it("rejects a snapshot stored for another deployment", () => {
    expect(isSnapshot(valid(), cacheKey(97, 999n, 2))).toBe(false);
  });

  it("rejects an older schema instead of patching it", () => {
    expect(isSnapshot({ ...valid(), schema: CHAIN_CACHE_SCHEMA - 1 }, key)).toBe(false);
  });

  it("rejects damaged fields", () => {
    const broken = [
      { ...valid(), records: "x" }, { ...valid(), recordsFrom: -1 }, { ...valid(), logsFrom: 5 }, { ...valid(), spent: {} },
      { ...valid(), treeLayers: [1, 2] }, { ...valid(), folded: null }, null, "snapshot",
    ];
    expect(broken.map((b) => isSnapshot(b, key))).toEqual(broken.map(() => false));
  });

  it("marks progress so an unchanged sync doesn't rewrite storage", () => {
    expect([progressMark([1, 2n, null]), progressMark([1, 2n, null]) === progressMark([1, 3n, null])]).toEqual(["1:2:-", false]);
  });
});

describe("claim ratios kept between visits", () => {
  it("round-trip through export and import", () => {
    // #given ratios read in an earlier visit
    const before = new FoldedRatios();
    before.importState({ ratios: new Map([["0xab", 7n]]), next: new Map([[1n, 3n]]), stamps: new Map([[1n, "10:2"]]) });
    // #when they are exported and imported into a fresh reader
    const after = new FoldedRatios();
    after.importState(before.exportState());
    // #then lookups match
    expect([after.get("0xAB"), after.exportState().next.get(1n), after.exportState().stamps.get(1n)]).toEqual([7n, 3n, "10:2"]);
  });

  it("skips entries of the wrong type", () => {
    const r = new FoldedRatios();
    r.importState({ ratios: new Map([["0xab", "7" as unknown as bigint]]), next: new Map(), stamps: new Map() });
    expect(r.get("0xab")).toBeNull();
  });
});
