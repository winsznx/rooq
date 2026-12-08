import { describe, expect, test } from "bun:test";
import { StaxBasketSource, parseBasketFeeds } from "../../src/lib/basket-price";

const NOW = Date.parse("2026-12-03T09:36:10Z");
const MAG7_FEED = `0x${"ab".repeat(32)}` as const;
const LIVE = { symbol: "sMAG7", priceUsd: 0.9770660996404483, status: "live", updatedAt: "2026-12-03T09:36:01.912Z" };

function sourceFor(body: Record<string, unknown>, urls: string[] = []): StaxBasketSource {
  const fetcher = <T>(url: string): Promise<T> => {
    urls.push(url);
    return Promise.resolve({ ...LIVE, ...body } as T);
  };
  return new StaxBasketSource(120, fetcher, () => NOW);
}

describe("RELAY_BASKET_FEEDS", () => {
  test("empty or unset means no basket feeds", () => {
    // #given no configuration #then nothing is relayed from Stax
    expect([parseBasketFeeds(undefined).size, parseBasketFeeds(" ").size]).toEqual([0, 0]);
  });

  test("parses the Mag 7 basket with the symbol Stax must report", () => {
    expect(parseBasketFeeds(`${MAG7_FEED}:mag7`).get(MAG7_FEED)).toEqual({ feedId: MAG7_FEED, id: "mag7", symbol: "sMAG7" });
  });

  test("refuses unknown baskets, malformed entries and duplicates", () => {
    // #given a typo or an unlisted basket #then startup fails instead of relaying the wrong price
    const bad = [`${MAG7_FEED}:mag8`, `${MAG7_FEED}:MAG7`, "0x1234:mag7", MAG7_FEED, `${MAG7_FEED}:mag7,${MAG7_FEED}:mag7`];
    expect(bad.map((raw) => { try { parseBasketFeeds(raw); return "parsed"; } catch { return "refused"; } })).toEqual(Array(bad.length).fill("refused"));
  });
});

describe("Stax basket oracle", () => {
  test("a live basket gives its NAV per token in 8 decimals from the basket's own URL", async () => {
    // #given Stax reporting sMAG7 live at $0.977 nine seconds ago
    const urls: string[] = [];
    const q = await sourceFor({}, urls).quote("mag7");
    // #then the relay writes 0.97706610 and records where it came from
    expect([q.status, q.status === "ok" ? q.answer8 : null, urls]).toEqual(["ok", 97706610n, ["https://stax.finance/api/v1/prices/mag7"]]);
  });

  test("writes nothing when the basket isn't live or reports another symbol", async () => {
    const [paused, wrong] = await Promise.all([sourceFor({ status: "paused" }).quote("mag7"), sourceFor({ symbol: "sQQQ" }).quote("mag7")]);
    expect([paused.status, wrong.status]).toEqual(["halted", "halted"]);
  });

  test("writes nothing for an old answer or an implausible price", async () => {
    const results = await Promise.all([
      sourceFor({ updatedAt: "2026-12-03T09:30:00Z" }).quote("mag7"),
      sourceFor({ priceUsd: 0 }).quote("mag7"),
      sourceFor({ priceUsd: "0.97" }).quote("mag7"),
      sourceFor({ updatedAt: undefined }).quote("mag7"),
    ]);
    expect(results.map((q) => q.status)).toEqual(["stale", "invalid", "invalid", "invalid"]);
  });
});
