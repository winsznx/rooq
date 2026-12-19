import type { Route } from "./http";
import { errorMessage, type Logger } from "./log";
import { VOLUME_BUCKET_SECONDS, type VolumeBucket } from "./trade-volume";
import type { VolumeSnapshot } from "./volume-source";

const DAY = 86_400;
const WEEK = 7 * DAY;
const CACHE_MS = 60_000;
const STATS_PER_MINUTE = 60;

/** One network's trading, summed over every market. A per-market figure never leaves this module. */
export interface NetworkStats {
  readonly network: string;
  /** "indexing": totals are partial; "unavailable": the network can't be read right now, which is not the same as zero. */
  readonly state: "ok" | "indexing" | "unavailable";
  readonly volumeUsd: { readonly last24h: number; readonly last7d: number; readonly allTime: number } | null;
  readonly trades: { readonly last24h: number; readonly last7d: number; readonly allTime: number } | null;
}

/**
 * GET /v1/stats. Aggregates only: totals per network and per deployment, never per market, per wallet or per trader,
 * because in a quiet market a per-market number can point at one position.
 */
export interface PublicStats {
  readonly network: string;
  readonly chainId: number;
  readonly asOf: number;
  /** Value held by the shielded pool, already public on-chain. Rounded to whole dollars. */
  readonly shieldedUsd: number | null;
  readonly liveMarkets: number;
  /** Distinct public wallets that shielded or received a withdrawal. Counts of public addresses only. */
  readonly wallets: number;
  /** Every network this server reads trading volume for; null where volume isn't configured here. */
  readonly volume: readonly NetworkStats[] | null;
  readonly competition: { readonly players: number; readonly qualified: number } | null;
}

export interface VolumeRead {
  readonly name: string;
  readonly snapshot: VolumeSnapshot | null;
}

export interface StatsDeps {
  readonly network: string;
  readonly chainId: number;
  shieldedUsd(): Promise<number>;
  liveMarkets(): number;
  wallets(): number;
  /** Resolves to null when this server has no volume token. */
  readonly volume: { reads(): Promise<readonly VolumeRead[] | null> };
  /** Null when no competition is configured here. */
  competition(): { players: number; qualified: number } | null;
  readonly log: Logger;
  now?(): number;
}

const sum = (rows: readonly VolumeBucket[], pick: (b: VolumeBucket) => number): number => rows.reduce((total, b) => total + pick(b), 0);
const within = (rows: readonly VolumeBucket[], now: number, seconds: number): VolumeBucket[] => rows.filter((b) => b.start + VOLUME_BUCKET_SECONDS > now - seconds);
const dollars = (usd: number): number => Math.round(usd);

export function networkStats(read: VolumeRead, now: number): NetworkStats {
  const { name, snapshot } = read;
  if (!snapshot) return { network: name, state: "unavailable", volumeUsd: null, trades: null };
  const all = snapshot.buckets;
  const day = within(all, now, DAY);
  const week = within(all, now, WEEK);
  return {
    network: name,
    state: snapshot.pending > 0 ? "indexing" : "ok",
    volumeUsd: { last24h: dollars(sum(day, (b) => b.usd)), last7d: dollars(sum(week, (b) => b.usd)), allTime: dollars(sum(all, (b) => b.usd)) },
    trades: { last24h: sum(day, (b) => b.trades), last7d: sum(week, (b) => b.trades), allTime: sum(all, (b) => b.trades) },
  };
}

export async function buildStats(deps: StatsDeps): Promise<PublicStats> {
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);
  let shieldedUsd: number | null = null;
  try {
    shieldedUsd = dollars(await deps.shieldedUsd());
  } catch (error) {
    deps.log.warn("stats_vault_failed", { message: errorMessage(error) });
  }
  let volume: NetworkStats[] | null = null;
  try {
    volume = (await deps.volume.reads())?.map((r) => networkStats(r, now)) ?? null;
  } catch (error) {
    deps.log.warn("stats_volume_failed", { message: errorMessage(error) });
  }
  return { network: deps.network, chainId: deps.chainId, asOf: now, shieldedUsd, liveMarkets: deps.liveMarkets(), wallets: deps.wallets(), volume, competition: deps.competition() };
}

export function statsRoute(deps: StatsDeps): Route {
  let cached: { at: number; body: string } | null = null;
  return {
    method: "GET",
    pattern: "/v1/stats",
    perMinute: STATS_PER_MINUTE,
    async handler() {
      if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), body: JSON.stringify(await buildStats(deps)) };
      return new Response(cached.body, {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60", "access-control-allow-origin": "*" },
      });
    },
  };
}
