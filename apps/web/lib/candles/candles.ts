/**
 * Candles for every listed market, from Hyperliquid's public market data. Crypto markets use Hyperliquid's own perp of
 * the same name; US stocks, gold (GOLD), WTI oil (CL) and the S&P 500 (SP500) use its xyz perps. Trades, funding and
 * liquidation still use Rooq's oracle, which the chart draws as a line on top, so the candles show the market and the line
 * shows what Rooq settles at.
 */

const HYPERLIQUID_CRYPTO = new Set(["BTC", "ETH", "SOL", "BNB", "HYPE", "PAXG", "ZEC", "AAVE", "TAO", "LTC", "VVV"]);
const HYPERLIQUID_STOCKS = new Set(["TSLA", "AMZN", "PLTR", "NFLX", "AMD", "NVDA", "CRCL", "MU", "COIN", "AAPL", "HOOD", "GOLD", "CL", "SP500"]);

export const CANDLE_RESOLUTIONS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
export type CandleResolution = (typeof CANDLE_RESOLUTIONS)[number];

export const RESOLUTION_LABEL: Record<CandleResolution, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H", "1d": "1D", "1w": "1W" };

/** Seconds per candle. */
export const RESOLUTION_SECONDS: Record<CandleResolution, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3_600, "4h": 14_400, "1d": 86_400, "1w": 604_800 };

/**
 * The oracle line resampled to the candles' times: the last oracle price in each candle's window, stamped with the
 * candle's open time. Lightweight Charts gives every timestamp its own slot, so unaligned minute points would crowd the
 * axis and squeeze the candles.
 */
export function alignToCandles(points: readonly { time: number; price: number }[], candleTimes: readonly number[], resolution: CandleResolution): { time: number; value: number }[] {
  if (candleTimes.length === 0) return [];
  const step = RESOLUTION_SECONDS[resolution];
  const first = candleTimes[0]!;
  const byBucket = new Map<number, number>();
  for (const p of points) {
    if (p.time < first) continue;
    const bucket = first + Math.floor((p.time - first) / step) * step;
    byBucket.set(bucket, p.price);
  }
  const allowed = new Set(candleTimes);
  return [...byBucket.entries()].filter(([t]) => allowed.has(t)).sort((x, y) => x[0] - y[0]).map(([time, value]) => ({ time, value }));
}

/** About 700 candles per view: enough history to read a trend without a heavy request. */
export const RESOLUTION_LOOKBACK_SECONDS: Record<CandleResolution, number> = {
  "1m": 12 * 3_600,
  "5m": 3 * 86_400,
  "15m": 7 * 86_400,
  "1h": 30 * 86_400,
  "4h": 120 * 86_400,
  "1d": 730 * 86_400,
  "1w": 5 * 365 * 86_400,
};

/** How long a response may be reused: the newest candle changes often on short resolutions, rarely on long ones. */
export const RESOLUTION_CACHE_SECONDS: Record<CandleResolution, number> = { "1m": 10, "5m": 20, "15m": 30, "1h": 60, "4h": 120, "1d": 300, "1w": 600 };

export interface Candle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

export interface CandlesResponse {
  readonly symbol: string;
  readonly resolution: CandleResolution;
  readonly candles: readonly Candle[];
}

export function isCandleResolution(value: string | null): value is CandleResolution {
  return value !== null && (CANDLE_RESOLUTIONS as readonly string[]).includes(value);
}

/** Hyperliquid's coin for a Rooq market symbol, or null when Hyperliquid doesn't list it. */
export function candleCoinFor(symbol: string): string | null {
  const s = symbol.toUpperCase();
  if (HYPERLIQUID_CRYPTO.has(s)) return s;
  if (HYPERLIQUID_STOCKS.has(s)) return `xyz:${s}`;
  return null;
}

interface HyperliquidCandle {
  readonly t: number;
  readonly o: string;
  readonly h: string;
  readonly l: string;
  readonly c: string;
}

function isHyperliquidCandle(row: unknown): row is HyperliquidCandle {
  if (typeof row !== "object" || row === null) return false;
  const r = row as Record<string, unknown>;
  return typeof r.t === "number" && ["o", "h", "l", "c"].every((k) => typeof r[k] === "string");
}

/** Turns Hyperliquid's candleSnapshot body into candles, oldest first, in seconds. Malformed rows are dropped. */
export function parseHyperliquidCandles(body: unknown): Candle[] {
  if (!Array.isArray(body)) throw new Error("Candle response has an unexpected shape");
  const out: Candle[] = [];
  for (const row of body) {
    if (!isHyperliquidCandle(row)) continue;
    const candle = { time: Math.floor(row.t / 1000), open: Number(row.o), high: Number(row.h), low: Number(row.l), close: Number(row.c) };
    if (Object.values(candle).every(Number.isFinite)) out.push(candle);
  }
  return out.sort((a, b) => a.time - b.time);
}
