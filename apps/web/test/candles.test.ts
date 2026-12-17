import { describe, expect, it } from "vitest";
import { alignToCandles, candleCoinFor, isCandleResolution, parseHyperliquidCandles } from "../lib/candles/candles";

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

describe("alignToCandles", () => {
  it("keeps the last oracle price in each candle window, on the candle's time", () => {
    const candles = [3_600, 7_200, 10_800];
    const points = [
      { time: 100, price: 1 },
      { time: 3_700, price: 2 },
      { time: 5_000, price: 3 },
      { time: 7_300, price: 4 },
    ];
    expect(alignToCandles(points, candles, "1h")).toEqual([
      { time: 3_600, value: 3 },
      { time: 7_200, value: 4 },
    ]);
  });

  it("returns nothing without candles", () => {
    expect(alignToCandles([{ time: 1, price: 1 }], [], "1h")).toEqual([]);
  });
});
