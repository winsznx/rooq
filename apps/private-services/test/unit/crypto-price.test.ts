import { describe, expect, test } from "bun:test";
import { CryptoPriceSource, HyperliquidPriceSource, parseCryptoFeeds, parseCryptoSource } from "../../src/lib/crypto-price";

const NOW = Date.parse("2026-11-21T22:00:00Z");
const BTC_FEED = `0x${"ab".repeat(32)}` as const;
const ETH_FEED = `0x${"cd".repeat(32)}` as const;
const HYPE_FEED = `0x${"ef".repeat(32)}` as const;

function sourceFor(ticker: Record<string, unknown>, urls: string[] = []): CryptoPriceSource {
  const fetcher = <T>(url: string): Promise<T> => {
    urls.push(url);
    return Promise.resolve({ bid: "60083.05", ask: "60083.07", time: "2026-11-21T21:59:50.123456Z", ...ticker } as T);
  };
  return new CryptoPriceSource(120, fetcher, () => NOW);
}

describe("RELAY_CRYPTO_FEEDS", () => {
  test("empty or unset means no crypto feeds", () => {
    // #given no configuration #then nothing is relayed from Coinbase
    expect([parseCryptoFeeds(undefined).size, parseCryptoFeeds("  ").size]).toEqual([0, 0]);
  });

  test("parses BTC and ETH feeds and lowercases the id", () => {
    const feeds = parseCryptoFeeds(`${BTC_FEED.toUpperCase().replace("0X", "0x")}:BTC, ${ETH_FEED}:ETH`);
    expect([feeds.get(BTC_FEED), feeds.get(ETH_FEED)]).toEqual([{ feedId: BTC_FEED, symbol: "BTC" }, { feedId: ETH_FEED, symbol: "ETH" }]);
  });

  test("parses a HYPE feed, the Elysium gas token's perp", () => {
    expect(parseCryptoFeeds(`${HYPE_FEED}:HYPE`).get(HYPE_FEED)).toEqual({ feedId: HYPE_FEED, symbol: "HYPE" });
  });

  test("refuses symbols outside the allowlist, malformed entries and duplicates", () => {
    // #given a typo or an unlisted product #then startup fails instead of relaying the wrong price
    const bad = [`${BTC_FEED}:DOGE`, `${BTC_FEED}:btc`, `${HYPE_FEED}:hype`, `${HYPE_FEED}:HYPER`, `0x1234:BTC`, `${BTC_FEED}`, `${BTC_FEED}:BTC,${BTC_FEED}:ETH`];
    expect(bad.map((raw) => { try { parseCryptoFeeds(raw); return "parsed"; } catch { return "refused"; } })).toEqual(Array(bad.length).fill("refused"));
  });
});

describe("Coinbase crypto reference", () => {
  test("a live ticker gives the bid/ask mid in 8 decimals", async () => {
    const urls: string[] = [];
    const q = await sourceFor({}, urls).quote("BTC");
    expect([q, urls[0]]).toEqual([
      { status: "ok", answer8: 6_008_306_000_000n, bid: "60083.05", ask: "60083.07", multiplier: "1", sourceAt: "2026-11-21T21:59:50.123456Z", ageSeconds: 9.877 },
      "https://api.exchange.coinbase.com/products/BTC-USD/ticker",
    ]);
  });

  test("HYPE reads HYPE-USD, including Coinbase's nanosecond timestamps", async () => {
    // #given the shape HYPE-USD returned on 2026-11-26 #then the mid is written and the age counts from the truncated time
    const urls: string[] = [];
    const q = await sourceFor({ bid: "63.22", ask: "63.23", time: "2026-11-21T21:59:55.104122183Z" }, urls).quote("HYPE");
    expect([q, urls[0]]).toEqual([
      { status: "ok", answer8: 6_322_500_000n, bid: "63.22", ask: "63.23", multiplier: "1", sourceAt: "2026-11-21T21:59:55.104122183Z", ageSeconds: 4.896 },
      "https://api.exchange.coinbase.com/products/HYPE-USD/ticker",
    ]);
  });

  test("fails closed on an old, crossed, zero or malformed ticker", async () => {
    const results = await Promise.all([
      sourceFor({ time: "2026-11-21T21:55:00Z" }).quote("BTC"),
      sourceFor({ bid: "60100", ask: "60000" }).quote("BTC"),
      sourceFor({ bid: "0", ask: "1" }).quote("BTC"),
      sourceFor({ bid: "-1" }).quote("BTC"),
      sourceFor({ time: undefined }).quote("BTC"),
    ]);
    expect(results.map((r) => r.status)).toEqual(["stale", "invalid", "invalid", "invalid", "invalid"]);
  });
});

describe("HyperliquidPriceSource", () => {
  const universe = [{ name: "BTC" }, { name: "ETH" }, { name: "OLD", isDelisted: true }, { name: "SOL" }];
  const ctxs = [{ oraclePx: "60051.0", markPx: "60040.0" }, { oraclePx: "1658.71", markPx: "1657.9" }, { oraclePx: "1.0", markPx: "1.0" }, { oraclePx: "71.47", markPx: "80.00" }];
  const make = (calls: { n: number }) => new HyperliquidPriceSource(2_000, async () => { calls.n++; return [{ universe }, ctxs]; }, () => 1_000_000);

  test("returns the oracle price in feed units", async () => {
    const q = await make({ n: 0 }).quote("BTC");
    expect(q.status).toBe("ok");
    if (q.status === "ok") expect(q.answer8).toBe(6_005_100_000_000n);
  });

  test("one fetch serves every symbol within the cache window", async () => {
    const calls = { n: 0 };
    const src = make(calls);
    await src.quote("BTC");
    await src.quote("ETH");
    expect(calls.n).toBe(1);
  });

  test("refuses an oracle far from mark", async () => {
    expect((await make({ n: 0 }).quote("SOL")).status).toBe("invalid");
  });

  test("refuses a symbol Hyperliquid doesn't list", async () => {
    expect((await make({ n: 0 }).quote("TAO")).status).toBe("invalid");
  });

  test("source name defaults to coinbase and rejects anything else", () => {
    expect(parseCryptoSource(undefined)).toBe("coinbase");
    expect(parseCryptoSource("hyperliquid")).toBe("hyperliquid");
    expect(() => parseCryptoSource("binance")).toThrow();
  });
});
