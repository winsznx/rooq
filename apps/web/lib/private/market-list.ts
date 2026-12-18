import { TESTNET_STOCK_TOKENS, type VerifiedAsset } from "@rooq/config";
import { ENV } from "@/lib/env";
import { CRYPTO_NETWORK } from "@/lib/network";
import { CRYPTO_PERPS, MACRO_PERPS, PARTNER_PERPS, PRIVATE_MARKET_BY_KEY, PRIVATE_POOL_BY_KEY, STOCK_PERPS } from "./markets";
import type { MarketView, PoolView, PrivateView } from "./types";

/** One listed market: its private perps market, its private pool, and the identity every screen shows for it. */
export interface ListedMarket {
  readonly key: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly assetClass: VerifiedAsset["assetClass"];
  readonly isTestFixture: boolean;
  readonly market: MarketView | null;
  readonly pool: PoolView | null;
}

/** Stock Tokens exist only on Robinhood Chain; local fixtures borrow their names. The other networks price stocks with perps instead (STOCK_PERPS). */
const STOCK_TOKENS: readonly VerifiedAsset[] = CRYPTO_NETWORK ? [] : TESTNET_STOCK_TOKENS;

function identity(key: string, label: string): Pick<ListedMarket, "symbol" | "name" | "logoUrl" | "assetClass" | "isTestFixture"> {
  const asset = STOCK_TOKENS.find((a) => a.symbol === key);
  const crypto = CRYPTO_PERPS[key];
  const stock = CRYPTO_NETWORK ? STOCK_PERPS[key] : undefined;
  const macro = CRYPTO_NETWORK ? MACRO_PERPS[key] : undefined;
  const partner = CRYPTO_NETWORK ? undefined : PARTNER_PERPS[key];
  const isTestFixture = ENV !== "testnet" && !CRYPTO_NETWORK;
  const name = asset?.name ?? crypto?.name ?? stock?.name ?? macro?.name ?? partner?.name ?? label;
  const logoUrl = asset?.logo?.url ?? crypto?.logoUrl ?? stock?.logoUrl ?? macro?.logoUrl ?? partner?.logoUrl ?? null;
  return { symbol: asset?.symbol ?? (crypto ? key : partner?.symbol ?? label), name, logoUrl, assetClass: isTestFixture ? "test-fixture" : (asset?.assetClass ?? (stock ? "stock" : macro?.assetClass ?? "crypto")), isTestFixture };
}

/** Every key this build lists, perps or spot, in config order. */
export const LISTED_KEYS: readonly string[] = [...new Set([...PRIVATE_MARKET_BY_KEY.keys(), ...PRIVATE_POOL_BY_KEY.keys()])];

/** The identity of a listed key from static config, so a screen can name the market before chain state loads. */
export function listedIdentity(key: string): Pick<ListedMarket, "symbol" | "name" | "logoUrl" | "assetClass" | "isTestFixture"> | null {
  return PRIVATE_MARKET_BY_KEY.has(key) || PRIVATE_POOL_BY_KEY.has(key) ? identity(key, key) : null;
}

export function listedMarkets(view: Pick<PrivateView, "markets" | "pools">): ListedMarket[] {
  const out: ListedMarket[] = [];
  for (const key of LISTED_KEYS) {
    const id = PRIVATE_MARKET_BY_KEY.get(key);
    const poolId = PRIVATE_POOL_BY_KEY.get(key);
    const market = id === undefined ? null : (view.markets.find((m) => m.id === id) ?? null);
    const pool = poolId === undefined ? null : (view.pools.find((p) => p.id === poolId) ?? null);
    if (market || pool) out.push({ key, market, pool, ...identity(key, key) });
  }
  // Markets created on chain have no mapped asset yet. They list under their id, like any other.
  for (const m of view.markets) {
    if ([...PRIVATE_MARKET_BY_KEY.values()].includes(m.id)) continue;
    out.push({ key: m.id.toString(), market: m, pool: null, ...identity(m.id.toString(), m.label), name: "Created market" });
  }
  return out;
}

export const findListed = (list: readonly ListedMarket[], key: string): ListedMarket | undefined => list.find((m) => m.key === key);
