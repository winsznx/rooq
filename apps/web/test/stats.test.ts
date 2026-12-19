import { describe, expect, test } from "vitest";
import { combineStats, formatCount, formatUsd, type PublicStats, type StatsSource } from "../lib/stats";

const SOURCES: StatsSource[] = [
  { network: "Robinhood Chain", label: "Robinhood Chain", url: "https://a" },
  { network: "BNB Chain", label: "BNB Chain", url: "https://b" },
  { network: "Elysium", label: "Elysium", url: "https://c" },
];

const w = (d: number, wk: number, all: number) => ({ last24h: d, last7d: wk, allTime: all });

const robinhood: PublicStats = {
  network: "Robinhood Chain testnet", chainId: 46630, asOf: 1_800_000_100, shieldedUsd: 10_000, liveMarkets: 8, wallets: 300,
  volume: [
    { network: "Robinhood Chain", state: "ok", volumeUsd: w(100, 700, 5_000), trades: w(2, 14, 90) },
    { network: "BNB Chain", state: "indexing", volumeUsd: w(50, 300, 2_000), trades: w(1, 6, 40) },
    { network: "Elysium", state: "unavailable", volumeUsd: null, trades: null },
  ],
  competition: { players: 11, qualified: 5 },
};
const bnb: PublicStats = { network: "BNB Chain testnet", chainId: 97, asOf: 1_800_000_000, shieldedUsd: 4_000, liveMarkets: 16, wallets: 120, volume: null, competition: null };

describe("combineStats", () => {
  test("joins each network's own figures with the volume another server reported", () => {
    const view = combineStats(SOURCES, [robinhood, bnb, null]);
    expect(view.rows[1]).toMatchObject({ label: "BNB Chain", reachable: true, shieldedUsd: 4_000, liveMarkets: 16, volumeUsd: w(50, 300, 2_000), partial: true });
  });

  test("sums only the known parts into the combined totals", () => {
    const view = combineStats(SOURCES, [robinhood, bnb, null]);
    expect(view.combined).toEqual({ volumeUsd: w(150, 1_000, 7_000), trades: w(3, 20, 130), shieldedUsd: 14_000, liveMarkets: 24 });
  });

  test("a network that didn't answer is marked unreachable with no numbers", () => {
    const view = combineStats(SOURCES, [robinhood, bnb, null]);
    expect(view.rows[2]).toMatchObject({ label: "Elysium", reachable: false, shieldedUsd: null, volumeUsd: null });
  });

  test("takes the competition from whichever server runs it, and the newest read time", () => {
    const view = combineStats(SOURCES, [robinhood, bnb, null]);
    expect([view.competition, view.asOf]).toEqual([{ players: 11, qualified: 5 }, 1_800_000_100]);
  });

  test("with every network down there are no totals", () => {
    const view = combineStats(SOURCES, [null, null, null]);
    expect(view.combined).toEqual({ volumeUsd: null, trades: null, shieldedUsd: null, liveMarkets: 0 });
  });

  test("formats missing values as not available", () => {
    expect([formatUsd(null), formatCount(null), formatUsd(1234.4), formatCount(1234)]).toEqual(["Not available", "Not available", "$1,234", "1,234"]);
  });
});
