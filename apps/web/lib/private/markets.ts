import { IS_ELYSIUM } from "@/lib/network";

/**
 * Which private market and pool back which listed market. The market list, header and chart come from the public market
 * data; this names the private market behind each. Testnet sets both maps at deploy; the defaults fit the local stack.
 */
function parse(raw: string | undefined, fallback: string): ReadonlyMap<string, bigint> {
  return new Map((raw ?? fallback).split(",").map((e) => e.trim()).filter(Boolean).map((e) => {
    const [key, id] = e.split(":");
    return [key!, BigInt(id!)] as const;
  }));
}

/** Elysium launches perps only, so its defaults name the three crypto markets and no pool. */
export const PRIVATE_MARKET_BY_KEY = parse(process.env.NEXT_PUBLIC_PRIVATE_MARKET_MAP, IS_ELYSIUM ? "BTC:1,ETH:2,PAXG:3,HYPE:4,SOL:5,ZEC:6,BNB:7,AAVE:8,TAO:9,LTC:10,VVV:11" : "TSLA:1,AMZN:2");
export const PRIVATE_POOL_BY_KEY = parse(process.env.NEXT_PUBLIC_PRIVATE_POOL_MAP, IS_ELYSIUM ? "" : "TSLA:1");
/** No mapped pool means no spot: swap, liquidity and the spot tab are hidden rather than shown empty. */
export const SPOT_ENABLED: boolean = PRIVATE_POOL_BY_KEY.size > 0;

/**
 * Perps-only crypto markets, created on chain after deployment on a Coinbase-referenced TEST feed. They have no Stock Token
 * entry to take a name and logo from, so they're listed here. The market map env still decides which id each one is.
 */
export const CRYPTO_PERPS: Readonly<Record<string, { readonly name: string; readonly logoUrl: string }>> = {
  BTC: { name: "Bitcoin", logoUrl: "/logos/btc.png" },
  ETH: { name: "Ethereum", logoUrl: "/logos/eth.png" },
  HYPE: { name: "Hyperliquid", logoUrl: "/logos/hype.png" },
  SOL: { name: "Solana", logoUrl: "/logos/sol.png" },
  PAXG: { name: "PAX Gold", logoUrl: "/logos/paxg.png" },
  ZEC: { name: "Zcash", logoUrl: "/logos/zec.png" },
  BNB: { name: "BNB", logoUrl: "/logos/bnb.png" },
  AAVE: { name: "Aave", logoUrl: "/logos/aave.png" },
  TAO: { name: "Bittensor", logoUrl: "/logos/tao.png" },
  LTC: { name: "Litecoin", logoUrl: "/logos/ltc.png" },
  VVV: { name: "Venice", logoUrl: "/logos/vvv.png" },
};

export function keyForMarket(id: bigint): string | null {
  for (const [k, v] of PRIVATE_MARKET_BY_KEY) if (v === id) return k;
  return null;
}

/** Local fixture tokens stand in for canonical assets. Every screen shows the asset, so one token has one symbol and name. */
export const FIXTURE_DISPLAY: Readonly<Record<string, { readonly symbol: string; readonly name: string }>> = {
  tUSDG: { symbol: "USDG", name: "USDG" },
  tSTKA: { symbol: "TSLA", name: "Tesla" },
  tSTKB: { symbol: "AMZN", name: "Amazon" },
};
