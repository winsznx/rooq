import { toFeedUnits, type ReferenceQuote } from "@rooq/config";
import type { Hex } from "viem";

/**
 * TEST ONLY. Partner basket perps read the partner's own published price: Stax's Basket Oracle, the vault's NAV divided by
 * token supply (stax.finance/developers#oracle). Same fail-closed contract as the other relay sources: a basket that isn't
 * live, an answer older than the allowed age, a symbol that doesn't match or an implausible price returns no price, so
 * nothing is written and the feed ages past its heartbeat. There is no multiplier.
 */
export const STAX_RELAY_SOURCE = "TEST relay of Stax's Basket Oracle (stax.finance/api/v1/prices/{id}, the vault's NAV per token)";

/** Only these baskets may be relayed, each with the symbol Stax must report for it, so a typo can't point a feed elsewhere. */
export const BASKETS = { mag7: "sMAG7" } as const;
export type BasketId = keyof typeof BASKETS;

export interface BasketFeed {
  readonly feedId: Hex;
  readonly id: BasketId;
  readonly symbol: (typeof BASKETS)[BasketId];
}

const ENTRY = /^(0x[0-9a-fA-F]{64}):([a-z0-9]{2,16})$/;

const isBasketId = (s: string): s is BasketId => Object.hasOwn(BASKETS, s);

/** Parses `RELAY_BASKET_FEEDS`: comma-separated `feedId:basketId`, basketId one of BASKETS. */
export function parseBasketFeeds(raw: string | undefined): ReadonlyMap<Hex, BasketFeed> {
  const feeds = new Map<Hex, BasketFeed>();
  if (!raw?.trim()) return feeds;
  for (const part of raw.split(",")) {
    const match = ENTRY.exec(part.trim());
    if (!match) throw new Error(`RELAY_BASKET_FEEDS entry "${part.trim()}" is not feedId:basketId`);
    const feedId = match[1]!.toLowerCase() as Hex;
    const id = match[2]!;
    if (!isBasketId(id)) throw new Error(`RELAY_BASKET_FEEDS basket ${id} isn't one of ${Object.keys(BASKETS).join(", ")}`);
    if (feeds.has(feedId)) throw new Error(`RELAY_BASKET_FEEDS lists ${feedId} twice`);
    feeds.set(feedId, { feedId, id, symbol: BASKETS[id] });
  }
  return feeds;
}

interface StaxPrice {
  readonly symbol?: unknown;
  readonly priceUsd?: unknown;
  readonly status?: unknown;
  readonly updatedAt?: unknown;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5_000), headers: { accept: "application/json", "user-agent": "rooq-test-relay" } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return (await res.json()) as T;
}

export class StaxBasketSource {
  constructor(
    private readonly maxSourceAgeSeconds: number,
    private readonly fetcher: <T>(url: string) => Promise<T> = fetchJson,
    private readonly now: () => number = Date.now,
  ) {}

  /** Network and HTTP failures throw; the caller logs one feed's failure and moves on. */
  async quote(id: BasketId): Promise<ReferenceQuote> {
    const p = await this.fetcher<StaxPrice>(`https://stax.finance/api/v1/prices/${id}`);
    if (p.status !== "live" || p.symbol !== BASKETS[id]) return { status: "halted" };
    if (typeof p.priceUsd !== "number" || !Number.isFinite(p.priceUsd) || p.priceUsd <= 0 || typeof p.updatedAt !== "string") return { status: "invalid" };
    const ageSeconds = (this.now() - Date.parse(p.updatedAt)) / 1000;
    if (!(ageSeconds <= this.maxSourceAgeSeconds)) return { status: "stale", ageSeconds };
    const price = p.priceUsd.toFixed(8);
    const answer8 = toFeedUnits(price);
    if (answer8 === 0n) return { status: "invalid" };
    return { status: "ok", answer8, bid: price, ask: price, multiplier: "1", sourceAt: p.updatedAt, ageSeconds };
  }
}
