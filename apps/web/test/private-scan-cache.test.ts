import { beforeAll, describe, expect, it } from "vitest";

const stored = (v: unknown): unknown => JSON.parse(JSON.stringify(JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `n:${x.toString()}` : x)))), (_k, x: unknown) => (typeof x === "string" && /^n:-?\d+$/.test(x) ? BigInt(x.slice(2)) : x));

describe("decrypted results kept between visits", () => {
  let Scanner: typeof import("../lib/private/scanner").Scanner;
  beforeAll(async () => {
    const r = await import("../lib/private/account-runtime");
    await r.initCrypto();
    Scanner = r.Scanner;
  });

  it("survive storage with their numbers intact", () => {
    // #given a cache holding one decrypted note and one miss
    const note = { leafIndex: 7, asset: 1n, value: 2_500_000_000n, rho: 3n, blind: 4n, commitment: 5n, nullifier: 6n };
    const a = new Scanner(11n, 2);
    a.importCache({ v: 1, notes: [["9:5", note], ["9:8", null]], locks: [["12", null]], pairs: [], claims: [], lps: [] });
    // #when it is exported, stored as text and imported into a fresh scanner
    const b = new Scanner(11n, 2);
    b.importCache(stored(a.exportCache()));
    // #then the note comes back with bigint values and the miss stays a miss
    expect(b.exportCache()).toEqual(a.exportCache());
    expect(typeof (b.exportCache().notes[0]![1] as { value: unknown }).value).toBe("bigint");
  });

  it("ignores another version and damaged rows", () => {
    const s = new Scanner(11n, 2);
    s.importCache({ v: 99, notes: [["a", null]], locks: [], pairs: [], claims: [], lps: [] });
    s.importCache({ v: 1, notes: [["a"], [1, null], ["b", "text"], ["c", null]], locks: "x", pairs: [], claims: [], lps: [] });
    expect([s.cacheSize(), s.exportCache().notes.map((n) => n[0])]).toEqual([1, ["c"]]);
  });

  it("ignores a missing or malformed cache", () => {
    const s = new Scanner(11n, 2);
    for (const bad of [null, undefined, "x", 3, []]) s.importCache(bad);
    expect(s.cacheSize()).toBe(0);
  });
});
