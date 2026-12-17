import { keccak256, toBytes, type Hex } from "viem";

/**
 * Markets created after deployment aren't in the deployment file, so a script only has their id. Their feed id is
 * keccak256("ROOQ:private-v1:<TICKER>/USD") (partner-market.ts), so the ticker can be recovered from a list of candidates.
 */
export const KNOWN_TICKERS = [
  "BTC", "ETH", "BNB", "SOL", "HYPE", "PAXG", "ZEC", "AAVE", "TAO", "LTC", "VVV", "XRP", "DOGE", "ADA", "AVAX", "LINK", "SUI",
  "TSLA", "AMZN", "PLTR", "NFLX", "AMD", "NVDA", "AAPL", "MSFT", "GOOGL", "META", "CRCL", "MU", "COIN", "HOOD", "MSTR", "SPY", "QQQ",
  "GOLD", "CL", "SP500", "SMAG7",
] as const;

const BY_FEED: ReadonlyMap<string, string> = new Map(KNOWN_TICKERS.map((t) => [keccak256(toBytes(`ROOQ:private-v1:${t}/USD`)).toLowerCase(), t]));

/** The ticker behind a feed id, or null when it isn't one of the known tickers. */
export function tickerForFeed(feedId: Hex | string): string | null {
  return BY_FEED.get(feedId.toLowerCase()) ?? null;
}
