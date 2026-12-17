import { BASE_LIVE } from "@rooq/config";

/**
 * Public stats: totals per network and combined, read from each network's analytics `/v1/stats`. Aggregates only;
 * nothing here is ever broken down by market, wallet or trader.
 */

export interface StatsSource {
  /** The name each network's volume is reported under by the analytics service. */
  readonly network: string;
  readonly label: string;
  readonly url: string;
}

export const STATS_SOURCES: readonly StatsSource[] = [
  { network: "Robinhood Chain", label: "Robinhood Chain", url: process.env.STATS_API_ROBINHOOD ?? "https://api.rooq.trade" },
  { network: "BNB Chain", label: "BNB Chain", url: process.env.STATS_API_BNB ?? "https://bnb-api.rooq.trade" },
  { network: "Elysium", label: "Elysium", url: process.env.STATS_API_ELYSIUM ?? "https://elysium-api.rooq.trade" },
  ...(BASE_LIVE ? [{ network: "Base", label: "Base", url: process.env.STATS_API_BASE ?? "https://base-api.rooq.trade" }] : []),
];

export interface Windowed {
  readonly last24h: number;
  readonly last7d: number;
  readonly allTime: number;
}

export interface NetworkVolume {
  readonly network: string;
  readonly state: "ok" | "indexing" | "unavailable";
  readonly volumeUsd: Windowed | null;
  readonly trades: Windowed | null;
}

/** The body of `GET /v1/stats`. */
export interface PublicStats {
  readonly network: string;
  readonly chainId: number;
  readonly asOf: number;
  readonly shieldedUsd: number | null;
  readonly liveMarkets: number;
  readonly wallets: number;
  readonly volume: readonly NetworkVolume[] | null;
  readonly competition: { readonly players: number; readonly qualified: number } | null;
}

export interface ChainRow {
  readonly label: string;
  /** False when this network's stats endpoint didn't answer. */
  readonly reachable: boolean;
  readonly shieldedUsd: number | null;
  readonly liveMarkets: number | null;
  readonly wallets: number | null;
  readonly volumeUsd: Windowed | null;
  readonly trades: Windowed | null;
  /** True when this network's volume is still being indexed, so its totals are partial. */
  readonly partial: boolean;
}

export interface StatsView {
  readonly rows: readonly ChainRow[];
  readonly combined: {
    readonly volumeUsd: Windowed | null;
    readonly trades: Windowed | null;
    readonly shieldedUsd: number | null;
    readonly liveMarkets: number;
  };
  readonly competition: { readonly players: number; readonly qualified: number } | null;
  readonly asOf: number | null;
}

const addWindowed = (rows: readonly (Windowed | null)[]): Windowed | null => {
  const known = rows.filter((r): r is Windowed => r !== null);
  if (known.length === 0) return null;
  return known.reduce((a, b) => ({ last24h: a.last24h + b.last24h, last7d: a.last7d + b.last7d, allTime: a.allTime + b.allTime }));
};

/** Joins each network's own reply with the volume rows any server reported, then sums the known parts. */
export function combineStats(sources: readonly StatsSource[], replies: readonly (PublicStats | null)[]): StatsView {
  const volumeByNetwork = new Map<string, NetworkVolume>();
  for (const reply of replies) for (const v of reply?.volume ?? []) {
    const held = volumeByNetwork.get(v.network);
    if (!held || held.state === "unavailable") volumeByNetwork.set(v.network, v);
  }
  const rows: ChainRow[] = sources.map((s, i) => {
    const own = replies[i] ?? null;
    const v = volumeByNetwork.get(s.network);
    return {
      label: s.label,
      reachable: own !== null,
      shieldedUsd: own?.shieldedUsd ?? null,
      liveMarkets: own?.liveMarkets ?? null,
      wallets: own?.wallets ?? null,
      volumeUsd: v?.volumeUsd ?? null,
      trades: v?.trades ?? null,
      partial: v?.state === "indexing",
    };
  });
  const shielded = rows.map((r) => r.shieldedUsd).filter((n): n is number => n !== null);
  const asOf = replies.reduce<number | null>((latest, r) => (r && (latest === null || r.asOf > latest) ? r.asOf : latest), null);
  return {
    rows,
    combined: {
      volumeUsd: addWindowed(rows.map((r) => r.volumeUsd)),
      trades: addWindowed(rows.map((r) => r.trades)),
      shieldedUsd: shielded.length > 0 ? shielded.reduce((a, b) => a + b, 0) : null,
      liveMarkets: rows.reduce((n, r) => n + (r.liveMarkets ?? 0), 0),
    },
    competition: replies.find((r) => r?.competition)?.competition ?? null,
    asOf,
  };
}

async function fetchStats(source: StatsSource): Promise<PublicStats | null> {
  try {
    const res = await fetch(`${source.url}/v1/stats`, { next: { revalidate: 60 }, signal: AbortSignal.timeout(8_000) });
    return res.ok ? ((await res.json()) as PublicStats) : null;
  } catch {
    return null;
  }
}

export async function loadStats(sources: readonly StatsSource[] = STATS_SOURCES): Promise<StatsView> {
  return combineStats(sources, await Promise.all(sources.map(fetchStats)));
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const COUNT = new Intl.NumberFormat("en-US");

export const formatUsd = (n: number | null): string => (n === null ? "Not available" : USD.format(n));
export const formatCount = (n: number | null): string => (n === null ? "Not available" : COUNT.format(n));
