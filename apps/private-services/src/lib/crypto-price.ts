import { toFeedUnits, type ReferenceQuote } from "@rooq/config";
import type { Hex } from "viem";

/**
 * TEST ONLY. Crypto perps read a public crypto price instead of Robinhood's Stock Token reference: Coinbase Exchange's ticker
 * (Robinhood Chain) or Hyperliquid's validator oracle (Elysium), chosen per stack by RELAY_CRYPTO_SOURCE. Same fail-closed
 * contract as ReferencePriceSource: an unreachable, old or implausible quote returns no price, so nothing is written and the
 * feed ages past its heartbeat. There is no multiplier.
 */
export const CRYPTO_RELAY_SOURCE = "TEST relay of api.exchange.coinbase.com/products/{symbol}-USD/ticker";
export const HYPERLIQUID_RELAY_SOURCE = "TEST relay of Hyperliquid's validator oracle price (api.hyperliquid.xyz/info metaAndAssetCtxs oraclePx)";

/** Only these symbols may be relayed, so a typo in the env can't point a feed at an unrelated product. */
export const CRYPTO_SYMBOLS = ["BTC", "ETH", "HYPE", "SOL", "PAXG", "ZEC", "BNB", "AAVE", "TAO", "LTC", "VVV"] as const;
export type CryptoSymbol = (typeof CRYPTO_SYMBOLS)[number];

/**
 * Stocks, gold (GOLD), WTI oil (CL) and the S&P 500 (SP500), which Hyperliquid's `xyz` perp dex prices around the clock.
 * Only the hyperliquid source has them; Coinbase doesn't.
 */
export const STOCK_SYMBOLS = ["TSLA", "NVDA", "CRCL", "MU", "NFLX", "COIN", "AAPL", "HOOD", "GOLD", "CL", "SP500"] as const;
export type StockSymbol = (typeof STOCK_SYMBOLS)[number];
const STOCK_DEX = "xyz";

export type RelayedSymbol = CryptoSymbol | StockSymbol;

export interface CryptoFeed {
  readonly feedId: Hex;
  readonly symbol: RelayedSymbol;
}

const ENTRY = /^(0x[0-9a-fA-F]{64}):([A-Z][A-Z0-9]{1,7})$/;

const isStockSymbol = (s: string): s is StockSymbol => (STOCK_SYMBOLS as readonly string[]).includes(s);
const isRelayedSymbol = (s: string): s is RelayedSymbol => isStockSymbol(s) || (CRYPTO_SYMBOLS as readonly string[]).includes(s);

/** Parses `RELAY_CRYPTO_FEEDS`: comma-separated `feedId:SYMBOL`, SYMBOL one of CRYPTO_SYMBOLS or STOCK_SYMBOLS. */
export function parseCryptoFeeds(raw: string | undefined): ReadonlyMap<Hex, CryptoFeed> {
  const feeds = new Map<Hex, CryptoFeed>();
  if (!raw?.trim()) return feeds;
  for (const part of raw.split(",")) {
    const match = ENTRY.exec(part.trim());
    if (!match) throw new Error(`RELAY_CRYPTO_FEEDS entry "${part.trim()}" is not feedId:SYMBOL`);
    const feedId = match[1]!.toLowerCase() as Hex;
    const symbol = match[2]!;
    if (!isRelayedSymbol(symbol)) throw new Error(`RELAY_CRYPTO_FEEDS symbol ${symbol} isn't one of ${[...CRYPTO_SYMBOLS, ...STOCK_SYMBOLS].join(", ")}`);
    if (feeds.has(feedId)) throw new Error(`RELAY_CRYPTO_FEEDS lists ${feedId} twice`);
    feeds.set(feedId, { feedId, symbol });
  }
  return feeds;
}

interface CoinbaseTicker {
  readonly bid?: string;
  readonly ask?: string;
  readonly time?: string;
}

const DECIMAL = /^\d+(\.\d+)?$/;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5_000), headers: { accept: "application/json", "user-agent": "rooq-test-relay" } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

export class CryptoPriceSource implements CryptoQuoteSource {
  constructor(
    private readonly maxSourceAgeSeconds: number,
    private readonly fetcher: <T>(url: string) => Promise<T> = fetchJson,
    private readonly now: () => number = Date.now,
  ) {}

  /** Network and HTTP failures throw; the caller logs one symbol's failure and moves on. */
  async quote(symbol: RelayedSymbol): Promise<ReferenceQuote> {
    if (isStockSymbol(symbol)) return { status: "invalid" };
    const t = await this.fetcher<CoinbaseTicker>(`https://api.exchange.coinbase.com/products/${symbol}-USD/ticker`);
    if (!t.bid || !t.ask || !t.time || !DECIMAL.test(t.bid) || !DECIMAL.test(t.ask)) return { status: "invalid" };
    const ageSeconds = (this.now() - Date.parse(t.time)) / 1000;
    if (!(ageSeconds <= this.maxSourceAgeSeconds)) return { status: "stale", ageSeconds };
    const bid = toFeedUnits(t.bid);
    const ask = toFeedUnits(t.ask);
    if (bid === 0n || ask < bid) return { status: "invalid" };
    return { status: "ok", answer8: (bid + ask) / 2n, bid: t.bid, ask: t.ask, multiplier: "1", sourceAt: t.time, ageSeconds };
  }
}

export type CryptoSourceName = "coinbase" | "hyperliquid";

export function parseCryptoSource(raw: string | undefined): CryptoSourceName {
  const value = (raw ?? "coinbase").trim() || "coinbase";
  if (value !== "coinbase" && value !== "hyperliquid") throw new Error(`RELAY_CRYPTO_SOURCE must be coinbase or hyperliquid, not ${value}`);
  return value;
}

export interface CryptoQuoteSource {
  quote(symbol: RelayedSymbol): Promise<ReferenceQuote>;
}

interface HyperliquidAssetCtx {
  readonly oraclePx?: string;
  readonly markPx?: string;
}

type HyperliquidMetaAndCtxs = [{ readonly universe: readonly { readonly name: string; readonly isDelisted?: boolean }[] }, readonly HyperliquidAssetCtx[]];

/** Mainnet API: Hyperliquid testnet prices are not maintained (oracle and mark can be far apart there). */
const HYPERLIQUID_INFO = "https://api.hyperliquid.xyz/info";

/** The oracle and mark price come from the same validator update; a larger gap means something is wrong, so write nothing. */
const MAX_ORACLE_MARK_GAP_BPS = 200n;

/**
 * Hyperliquid's validator oracle price: a stake-weighted median of each validator's median of centralized exchange prices,
 * updated about every three seconds. The API carries no timestamp, so freshness is the fetch itself; one fetch serves every
 * symbol on a dex for `cacheMs`, so a relay tick costs at most two requests, one for crypto and one for stocks.
 */
export class HyperliquidPriceSource implements CryptoQuoteSource {
  private readonly cached = new Map<string, { at: number; data: HyperliquidMetaAndCtxs }>();

  constructor(
    private readonly cacheMs = 2_000,
    private readonly poster: (url: string, body: unknown) => Promise<unknown> = postJson,
    private readonly now: () => number = Date.now,
  ) {}

  async quote(symbol: RelayedSymbol): Promise<ReferenceQuote> {
    const dex = isStockSymbol(symbol) ? STOCK_DEX : "";
    const name = dex ? `${dex}:${symbol}` : symbol;
    const { at, data: [meta, ctxs] } = await this.snapshot(dex);
    const index = meta.universe.findIndex((a) => a.name === name && !a.isDelisted);
    const ctx = index >= 0 ? ctxs[index] : undefined;
    if (!ctx?.oraclePx || !ctx.markPx || !DECIMAL.test(ctx.oraclePx) || !DECIMAL.test(ctx.markPx)) return { status: "invalid" };
    const oracle = toFeedUnits(ctx.oraclePx);
    const mark = toFeedUnits(ctx.markPx);
    if (oracle === 0n) return { status: "invalid" };
    const gap = oracle > mark ? oracle - mark : mark - oracle;
    if (gap * 10_000n > oracle * MAX_ORACLE_MARK_GAP_BPS) return { status: "invalid" };
    const sourceAt = new Date(at).toISOString();
    return { status: "ok", answer8: oracle, bid: ctx.oraclePx, ask: ctx.oraclePx, multiplier: "1", sourceAt, ageSeconds: 0 };
  }

  private async snapshot(dex: string): Promise<{ at: number; data: HyperliquidMetaAndCtxs }> {
    const t = this.now();
    const hit = this.cached.get(dex);
    if (hit && t - hit.at < this.cacheMs) return hit;
    const data = (await this.poster(HYPERLIQUID_INFO, { type: "metaAndAssetCtxs", ...(dex ? { dex } : {}) })) as HyperliquidMetaAndCtxs;
    if (!Array.isArray(data) || data.length !== 2 || !Array.isArray(data[0]?.universe) || !Array.isArray(data[1])) throw new Error("unexpected metaAndAssetCtxs shape");
    const entry = { at: t, data };
    this.cached.set(dex, entry);
    return entry;
  }
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(5_000),
    headers: { accept: "application/json", "content-type": "application/json", "user-agent": "rooq-test-relay" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}
