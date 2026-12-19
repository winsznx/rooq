import { NETWORK_ID } from "@/lib/network";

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

/** Crypto networks launch perps only, so their defaults name their deploy's markets (scripts/deploy-private-chain.sh) and no pool. */
const DEFAULT_MARKET_MAP: Readonly<Record<typeof NETWORK_ID, string>> = {
  robinhood: "TSLA:1,AMZN:2",
  elysium: "BTC:1,ETH:2,PAXG:3,HYPE:4,SOL:5,ZEC:6,BNB:7,AAVE:8,TAO:9,LTC:10,VVV:11",
  bnb: "BNB:1,BTC:2,ETH:3,SOL:4,HYPE:5,PAXG:6,ZEC:7,AAVE:8,TAO:9,LTC:10,VVV:11",
  base: "BTC:1,ETH:2,SOL:3,COIN:4,TSLA:5,NVDA:6,AAPL:7,HOOD:8,CRCL:9,GOLD:10,CL:11,SP500:12",
};
export const PRIVATE_MARKET_BY_KEY = parse(process.env.NEXT_PUBLIC_PRIVATE_MARKET_MAP, DEFAULT_MARKET_MAP[NETWORK_ID]);
export const PRIVATE_POOL_BY_KEY = parse(process.env.NEXT_PUBLIC_PRIVATE_POOL_MAP, NETWORK_ID === "robinhood" ? "TSLA:1" : "");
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

/**
 * Stock perps on the networks with no Stock Tokens, priced by Hyperliquid's xyz dex. Nobody can hold the share here, so they
 * carry the "stock" class and never the "Stock Token" label.
 */
export const STOCK_PERPS: Readonly<Record<string, { readonly name: string; readonly logoUrl: string }>> = {
  TSLA: { name: "Tesla", logoUrl: "/logos/tsla.png" },
  NVDA: { name: "Nvidia", logoUrl: "/logos/nvda.png" },
  CRCL: { name: "Circle", logoUrl: "/logos/crcl.png" },
  MU: { name: "Micron", logoUrl: "/logos/mu.png" },
  NFLX: { name: "Netflix", logoUrl: "/logos/nflx.png" },
  COIN: { name: "Coinbase", logoUrl: "/logos/coin.png" },
  AAPL: { name: "Apple", logoUrl: "/logos/aapl.png" },
  HOOD: { name: "Robinhood", logoUrl: "/logos/hood.png" },
};

/** Gold, oil and the S&P 500, priced by Hyperliquid's xyz dex like the stock perps, under their own class. */
export const MACRO_PERPS: Readonly<Record<string, { readonly name: string; readonly logoUrl: string; readonly assetClass: "commodity" | "index" }>> = {
  GOLD: { name: "Gold", logoUrl: "/logos/gold.png", assetClass: "commodity" },
  CL: { name: "WTI crude oil", logoUrl: "/logos/cl.png", assetClass: "commodity" },
  SP500: { name: "S&P 500", logoUrl: "/logos/sp500.png", assetClass: "index" },
};

/**
 * Partner markets on a partner's own TEST price feed (scripts/partner-market.ts). The key is the script's uppercased symbol;
 * the symbol shown is the partner's own spelling. No logo until the partner sends one, so the emblem shows the symbol.
 */
export const PARTNER_PERPS: Readonly<Record<string, { readonly symbol: string; readonly name: string; readonly logoUrl: string | null }>> = {
  SMAG7: { symbol: "sMAG7", name: "Stax Mag 7 basket", logoUrl: null },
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
