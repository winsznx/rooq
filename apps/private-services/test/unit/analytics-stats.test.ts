import { describe, expect, test } from "bun:test";
import { buildStats, networkStats, statsRoute, type StatsDeps, type VolumeRead } from "../../src/lib/analytics-stats";
import { createLogger } from "../../src/lib/log";
import type { VolumeBucket } from "../../src/lib/trade-volume";
import type { VolumeSnapshot } from "../../src/lib/volume-source";

const log = createLogger("analytics-stats-test");
const NOW = 1_800_000_000;
const DAY = 86_400;

const bucket = (start: number, market: number, usd: number, trades: number): VolumeBucket => ({ start, venue: "perps", kind: "open", market, usd, trades, unpriced: 0 }) as VolumeBucket;

const snapshot = (buckets: VolumeBucket[], pending = 0): VolumeSnapshot => ({
  chainId: 46630,
  buckets,
  markets: [{ venue: "perps", id: 1, label: "TSLA" }, { venue: "perps", id: 2, label: "AMZN" }],
  pending,
  unreadable: 0,
});

const reads: VolumeRead[] = [
  { name: "Robinhood Chain", snapshot: snapshot([bucket(NOW - 600, 1, 120.4, 2), bucket(NOW - 600, 2, 80.2, 1), bucket(NOW - 3 * DAY, 1, 50, 1), bucket(NOW - 30 * DAY, 2, 1000, 4)]) },
  { name: "BNB Chain", snapshot: null },
];

const deps = (over: Partial<StatsDeps> = {}): StatsDeps => ({
  network: "Robinhood Chain testnet",
  chainId: 46630,
  shieldedUsd: async () => 12_345.678,
  liveMarkets: () => 8,
  wallets: () => 42,
  volume: { reads: async () => reads },
  competition: () => ({ players: 11, qualified: 5 }),
  log,
  now: () => NOW,
  ...over,
});

/** Every key anywhere in the response, so a per-market or per-wallet field can't hide in a nested object. */
function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { out.add(k); keysOf(v, out); }
  return out;
}

describe("public stats", () => {
  test("sums every market into one total per window", () => {
    const s = networkStats(reads[0]!, NOW);
    expect(s.state).toBe("ok");
    expect(s.volumeUsd).toEqual({ last24h: 201, last7d: 251, allTime: 1251 });
    expect(s.trades).toEqual({ last24h: 3, last7d: 4, allTime: 8 });
  });

  test("an unreadable network is unavailable, not zero", () => {
    expect(networkStats(reads[1]!, NOW)).toEqual({ network: "BNB Chain", state: "unavailable", volumeUsd: null, trades: null });
  });

  test("a network still indexing says so", () => {
    expect(networkStats({ name: "Elysium", snapshot: snapshot([bucket(NOW, 1, 1, 1)], 5) }, NOW).state).toBe("indexing");
  });

  test("the response carries no per-market, per-wallet or per-trader field", async () => {
    const body = await buildStats(deps());
    const keys = keysOf(body);
    for (const forbidden of ["market", "markets", "id", "label", "venue", "address", "wallet", "handle", "trader", "size", "position", "buckets", "standings"]) {
      expect(keys.has(forbidden)).toBe(false);
    }
    expect(JSON.stringify(body)).not.toContain("TSLA");
    expect(JSON.stringify(body)).not.toContain("AMZN");
  });

  test("rounds the shielded value to whole dollars and passes the counts through", async () => {
    const body = await buildStats(deps());
    expect(body).toMatchObject({ network: "Robinhood Chain testnet", chainId: 46630, asOf: NOW, shieldedUsd: 12_346, liveMarkets: 8, wallets: 42, competition: { players: 11, qualified: 5 } });
  });

  test("a failing vault read or volume read leaves that part null", async () => {
    const body = await buildStats(deps({ shieldedUsd: async () => { throw new Error("rpc down"); }, volume: { reads: async () => { throw new Error("worker down"); } } }));
    expect(body.shieldedUsd).toBeNull();
    expect(body.volume).toBeNull();
    expect(body.liveMarkets).toBe(8);
  });

  test("no volume token and no competition give nulls", async () => {
    const body = await buildStats(deps({ volume: { reads: async () => null }, competition: () => null }));
    expect(body.volume).toBeNull();
    expect(body.competition).toBeNull();
  });

  test("the route is public, cacheable and caches for a minute", async () => {
    let calls = 0;
    const route = statsRoute(deps({ liveMarkets: () => ++calls }));
    expect(route.pattern).toBe("/v1/stats");
    expect(route.perMinute).toBeGreaterThan(0);
    const ctx = {} as Parameters<typeof route.handler>[0];
    const first = await route.handler(ctx);
    await route.handler(ctx);
    expect(calls).toBe(1);
    expect(first.headers.get("cache-control")).toBe("public, max-age=60");
  });
});
