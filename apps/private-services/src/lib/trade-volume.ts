import type { Hex } from "viem";
import type { PairEndEvent } from "./ledger";

export type VolumeVenue = "perps" | "spot";
export type VolumeKind = "open" | "reduce" | "close" | "liquidation" | "swap";

/** One version of a position, as a risk key decrypted it. `size` and `entry` are in WAD. */
export interface PairVersion {
  readonly market: bigint;
  readonly size: bigint;
  readonly entry: bigint;
  readonly nullifier: Hex;
  readonly tx: Hex;
  readonly block: bigint;
}

/** A private swap order. It only counts once a swap fills it. */
export interface SwapOrder {
  readonly pool: bigint;
  readonly asset: bigint;
  readonly amount: bigint;
  readonly nullifier: Hex;
}

/** A public mark, one per funding update, in chain order. */
export interface PublicMark {
  readonly market: bigint;
  readonly mark: bigint;
  readonly block: bigint;
}

/** How a spot asset turns into dollars: the collateral is the dollar, a token takes its perp market's mark. */
export interface SpotAsset {
  readonly decimals: number;
  readonly market: bigint | "collateral" | null;
}

export interface VolumeInput {
  readonly pairs: readonly PairVersion[];
  readonly ends: readonly PairEndEvent[];
  readonly swaps: readonly SwapOrder[];
  /** Where a nullifier was spent, if it was. */
  readonly spentIn: (nullifier: Hex) => { readonly block: bigint; readonly tx: Hex } | undefined;
  readonly marks: readonly PublicMark[];
  /** Transactions that changed a pool. An expired order's release isn't one. */
  readonly poolTxs: ReadonlySet<Hex>;
  readonly spotAsset: (asset: bigint) => SpotAsset | undefined;
}

export interface Trade {
  readonly venue: VolumeVenue;
  readonly kind: VolumeKind;
  /** Perp market id, or pool id for a swap. */
  readonly market: bigint;
  readonly block: bigint;
  /** Dollars with 6 decimals. Null when nothing public prices the asset. */
  readonly usd6: bigint | null;
}

const WAD_TO_USD6 = 10n ** 30n;
const notional = (size: bigint, price: bigint): bigint => (size * price) / WAD_TO_USD6;

function groupBy<T, K>(rows: readonly T[], keyOf: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

/** The latest mark at or before a block. A market's first trades can come before its first funding update, so they take that one. */
function markReader(marks: readonly PublicMark[]): (market: bigint, block: bigint) => bigint | null {
  const byMarket = groupBy(marks, (m) => m.market);
  return (market, block) => {
    const list = byMarket.get(market) ?? [];
    let found = list[0] ?? null;
    for (const m of list) {
      if (m.block > block) break;
      found = m;
    }
    return found?.mark ?? null;
  };
}

/**
 * Every fill since the deployment, counted once from the trader's side: opens at their entry, closes and liquidations at the
 * public mark, partial closes at the latest public mark, swaps by what went in. Funding and margin changes rewrite a position
 * without trading, so they count nothing.
 */
export function tradesOf(input: VolumeInput): Trade[] {
  const markAt = markReader(input.marks);
  const byNullifier = new Map(input.pairs.map((p) => [p.nullifier, p]));
  const replacedIn = groupBy(input.pairs, (p) => input.spentIn(p.nullifier)?.tx);
  const out: Trade[] = [];
  for (const p of input.pairs) {
    const before = replacedIn.get(p.tx)?.find((v) => v.market === p.market && v.entry === p.entry);
    if (!before) {
      out.push({ venue: "perps", kind: "open", market: p.market, block: p.block, usd6: notional(p.size, p.entry) });
    } else if (before.size > p.size) {
      const mark = markAt(p.market, p.block);
      out.push({ venue: "perps", kind: "reduce", market: p.market, block: p.block, usd6: mark === null ? null : notional(before.size - p.size, mark) });
    }
  }
  for (const e of input.ends) {
    const p = byNullifier.get(e.nullifier);
    // A position closed against a dead oracle has no mark and returns both margins, which is a close at entry.
    const usd6 = p ? notional(p.size, e.mark === 0n ? p.entry : e.mark) : null;
    out.push({ venue: "perps", kind: e.kind === "liquidated" ? "liquidation" : "close", market: e.market, block: e.block, usd6 });
  }
  for (const s of input.swaps) {
    const filled = input.spentIn(s.nullifier);
    if (!filled || !input.poolTxs.has(filled.tx)) continue;
    out.push({ venue: "spot", kind: "swap", market: s.pool, block: filled.block, usd6: swapUsd(s, filled.block, input.spotAsset(s.asset), markAt) });
  }
  return out.sort((a, b) => (a.block < b.block ? -1 : a.block > b.block ? 1 : 0));
}

function swapUsd(s: SwapOrder, block: bigint, asset: SpotAsset | undefined, markAt: (market: bigint, block: bigint) => bigint | null): bigint | null {
  if (!asset || asset.market === null) return null;
  const unit = 10n ** BigInt(asset.decimals);
  if (asset.market === "collateral") return (s.amount * 1_000_000n) / unit;
  const mark = markAt(asset.market, block);
  return mark === null ? null : (s.amount * mark) / (unit * 10n ** 12n);
}

export interface VolumeBucket {
  /** Start of the bucket, unix seconds. */
  readonly start: number;
  readonly venue: VolumeVenue;
  readonly kind: VolumeKind;
  readonly market: number;
  readonly usd: number;
  readonly trades: number;
  /** Trades in `trades` that nothing public could price, so `usd` leaves them out. */
  readonly unpriced: number;
}

/** Short enough that a rolling hour or day is right to within five minutes; charts regroup these by hour and by day. */
export const VOLUME_BUCKET_SECONDS = 300;

/** Groups trades by time, market and kind. `pending` counts trades whose block time isn't known yet; they aren't in any bucket. */
export function volumeBuckets(trades: readonly Trade[], timeOf: (block: bigint) => number | undefined): { readonly buckets: VolumeBucket[]; readonly pending: number } {
  const sums = new Map<string, { start: number; trade: Trade; usd6: bigint; trades: number; unpriced: number }>();
  let pending = 0;
  for (const t of trades) {
    const time = timeOf(t.block);
    if (time === undefined) {
      pending++;
      continue;
    }
    const start = Math.floor(time / VOLUME_BUCKET_SECONDS) * VOLUME_BUCKET_SECONDS;
    const key = `${start}:${t.venue}:${t.kind}:${t.market}`;
    const row = sums.get(key) ?? { start, trade: t, usd6: 0n, trades: 0, unpriced: 0 };
    row.trades++;
    if (t.usd6 === null) row.unpriced++;
    else row.usd6 += t.usd6;
    sums.set(key, row);
  }
  const buckets = [...sums.values()]
    .map((r) => ({ start: r.start, venue: r.trade.venue, kind: r.trade.kind, market: Number(r.trade.market), usd: Number(r.usd6) / 1e6, trades: r.trades, unpriced: r.unpriced }))
    .sort((a, b) => a.start - b.start);
  return { buckets, pending };
}
