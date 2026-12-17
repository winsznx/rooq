import { describe, expect, it } from "vitest";
import { candleCoinFor, isCandleResolution, parseHyperliquidCandles } from "../lib/candles/candles";

describe("candleCoinFor", () => {
  it("maps crypto markets to Hyperliquid's perp of the same name", () => {
    expect(candleCoinFor("BTC")).toBe("BTC");
    expect(candleCoinFor("paxg")).toBe("PAXG");
  });

  it("maps US stocks to Hyperliquid's xyz stock perps", () => {
    expect(candleCoinFor("TSLA")).toBe("xyz:TSLA");
    expect(candleCoinFor("NVDA")).toBe("xyz:NVDA");
  });

  it("returns null for markets Hyperliquid doesn't list", () => {
    expect(candleCoinFor("sMAG7")).toBeNull();
    expect(candleCoinFor("")).toBeNull();
  });
});

describe("isCandleResolution", () => {
  it("accepts every offered resolution and nothing else", () => {
    for (const r of ["1m", "5m", "15m", "1h", "4h", "1d", "1w"]) expect(isCandleResolution(r)).toBe(true);
    expect(isCandleResolution("2h")).toBe(false);
    expect(isCandleResolution(null)).toBe(false);
  });
});

describe("parseHyperliquidCandles", () => {
  it("converts milliseconds and strings, oldest first", () => {
    const body = [
      { t: 120_000, T: 179_999, s: "BTC", i: "1m", o: "2", c: "2.5", h: "3", l: "1", v: "10", n: 4 },
      { t: 60_000, T: 119_999, s: "BTC", i: "1m", o: "1", c: "1.5", h: "2", l: "0.5", v: "8", n: 3 },
    ];
    expect(parseHyperliquidCandles(body)).toEqual([
      { time: 60, open: 1, high: 2, low: 0.5, close: 1.5 },
      { time: 120, open: 2, high: 3, low: 1, close: 2.5 },
    ]);
  });

  it("drops malformed rows and non-finite values", () => {
    const body = [{ t: 60_000, o: "1", h: "x", l: "1", c: "1" }, { t: "bad" }, null, { t: 120_000, o: "1", h: "2", l: "1", c: "1.5" }];
    expect(parseHyperliquidCandles(body)).toHaveLength(1);
  });

  it("rejects a body that isn't a list", () => {
    expect(() => parseHyperliquidCandles({ error: "x" })).toThrow("unexpected shape");
  });
});
