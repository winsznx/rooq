import type { AdminVolume, AdminVolumeMarket, AdminVolumeNetwork, AdminVolumeTotals, SeriesPoint } from "@rooq/private-sdk/admin";
import { denseSeries, type Window } from "./analytics-series";
import { PORTS, type Env } from "./config";
import { ServiceError } from "./errors";
import { errorMessage, type Logger } from "./log";
import { VOLUME_BUCKET_SECONDS, type VolumeBucket, type VolumeVenue } from "./trade-volume";
import { VOLUME_PATH, type VolumeSnapshot } from "./volume-source";

const HOUR = 3_600;
const DAY = 86_400;

export interface VolumeNetwork {
  readonly name: string;
  /** Risk workers that can answer, tried in order. Either one alone has the whole history. */
  readonly urls: readonly string[];
}

/**
 * `VOLUME_SOURCES="BNB Chain=http://127.0.0.1:8914|http://127.0.0.1:8915,…"`, one entry per network with its risk workers.
 * Unset, only this stack's own workers are read.
 */
export function volumeNetworks(env: Env, ownName: string): VolumeNetwork[] {
  const raw = env.VOLUME_SOURCES?.trim();
  if (!raw) return [{ name: ownName, urls: [`http://127.0.0.1:${PORTS.riskA}`, `http://127.0.0.1:${PORTS.riskB}`] }];
  return raw.split(",").map((entry) => {
    const eq = entry.indexOf("=");
    const name = entry.slice(0, eq).trim();
    const urls = entry.slice(eq + 1).split("|").map((u) => u.trim().replace(/\/+$/, ""));
    if (eq <= 0 || name === "" || !urls.every((u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u))) throw new Error(`VOLUME_SOURCES entry "${entry.trim()}" must be <network>=http://127.0.0.1:<port>|…`);
    return { name, urls };
  });
}

export type VolumeFetcher = (url: string, token: string) => Promise<VolumeSnapshot>;

const fetchSnapshot: VolumeFetcher = async (url, token) => {
  const res = await fetch(`${url}${VOLUME_PATH}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2_500) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as VolumeSnapshot;
};

interface Read {
  readonly name: string;
  readonly snapshot: VolumeSnapshot | null;
}

const sum = (rows: readonly VolumeBucket[], pick: (b: VolumeBucket) => number): number => rows.reduce((total, b) => total + pick(b), 0);

/** A rolling window takes every bucket that overlaps it, so it can run up to one bucket long. */
const rolling = (rows: readonly VolumeBucket[], now: number, seconds: number): number => sum(rows.filter((b) => b.start + VOLUME_BUCKET_SECONDS > now - seconds), (b) => b.usd);

function totalsOf(rows: readonly VolumeBucket[], w: Window): AdminVolumeTotals {
  return { allTimeUsd: sum(rows, (b) => b.usd), inRangeUsd: sum(rows.filter((b) => b.start >= w.since), (b) => b.usd), last24hUsd: rolling(rows, w.now, DAY), lastHourUsd: rolling(rows, w.now, HOUR) };
}

export class VolumeBook {
  constructor(
    private readonly networks: readonly VolumeNetwork[],
    private readonly token: string | null,
    private readonly log: Logger,
    private readonly fetcher: VolumeFetcher = fetchSnapshot,
  ) {}

  async report(w: Window): Promise<AdminVolume> {
    const token = this.token;
    if (token === null) throw new ServiceError(503, "NOT_CONFIGURED", "Trading volume is not configured on this server (VOLUME_API_TOKEN is unset).", false);
    return volumeReport(await Promise.all(this.networks.map((n) => this.read(n, token))), w);
  }

  /** The raw snapshots, for the public stats totals. Null when no token is configured. */
  async reads(): Promise<Read[] | null> {
    const token = this.token;
    if (token === null) return null;
    return Promise.all(this.networks.map((n) => this.read(n, token)));
  }

  private async read(network: VolumeNetwork, token: string): Promise<Read> {
    for (const url of network.urls) {
      try {
        return { name: network.name, snapshot: await this.fetcher(url, token) };
      } catch (error) {
        this.log.warn("volume_source_failed", { network: network.name, url, message: errorMessage(error) });
      }
    }
    return { name: network.name, snapshot: null };
  }
}

export function volumeReport(reads: readonly Read[], w: Window): AdminVolume {
  const all = reads.flatMap((r) => r.snapshot?.buckets ?? []);
  const first = all.reduce((earliest, b) => Math.min(earliest, b.start), w.now);
  const series = (venue: VolumeVenue, window: Window): SeriesPoint[] =>
    denseSeries(all.filter((b) => b.venue === venue && b.start >= window.since).map((b) => ({ t: b.start, n: b.usd })), window, first);
  const hour: Window = { range: "7d", bucket: "hour", since: Math.floor((w.now - 7 * DAY) / HOUR) * HOUR, now: w.now };
  const day: Window = { range: "all", bucket: "day", since: 0, now: w.now };
  const inRange = all.filter((b) => b.start >= w.since);
  return {
    range: w.range,
    complete: reads.every((r) => r.snapshot !== null && r.snapshot.pending === 0),
    totals: totalsOf(all, w),
    split: { perpsUsd: sum(inRange.filter((b) => b.venue === "perps"), (b) => b.usd), spotUsd: sum(inRange.filter((b) => b.venue === "spot"), (b) => b.usd) },
    hourly: { perps: series("perps", hour), spot: series("spot", hour) },
    daily: { perps: series("perps", day), spot: series("spot", day) },
    networks: reads.map((r) => networkRow(r, w)),
    markets: reads.flatMap((r) => marketRows(r, w)).sort((a, b) => b.inRangeUsd - a.inRangeUsd || b.allTimeUsd - a.allTimeUsd),
  };
}

function networkRow({ name, snapshot }: Read, w: Window): AdminVolumeNetwork {
  if (!snapshot) return { network: name, state: "unavailable", totals: null, trades: 0, pending: 0, unreadable: 0, unpriced: 0 };
  const { buckets, pending, unreadable } = snapshot;
  return { network: name, state: pending > 0 ? "indexing" : "ok", totals: totalsOf(buckets, w), trades: sum(buckets, (b) => b.trades), pending, unreadable, unpriced: sum(buckets, (b) => b.unpriced) };
}

/** Markets with at least one trade. An idle market says nothing here that the Markets page doesn't. */
function marketRows({ name, snapshot }: Read, w: Window): AdminVolumeMarket[] {
  if (!snapshot) return [];
  return snapshot.markets.flatMap((m) => {
    const rows = snapshot.buckets.filter((b) => b.venue === m.venue && b.market === m.id);
    if (rows.length === 0) return [];
    const { allTimeUsd, inRangeUsd, last24hUsd } = totalsOf(rows, w);
    return [{ network: name, venue: m.venue, id: m.id, label: m.label, allTimeUsd, inRangeUsd, last24hUsd, trades: sum(rows, (b) => b.trades) }];
  });
}
