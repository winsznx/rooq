import { describe, expect, test } from "bun:test";
import { keccak256, toBytes } from "viem";
import { tickerForFeed } from "../../src/lib/market-names";

describe("market names from feed ids", () => {
  test("recovers the BNB stock markets created after deployment", () => {
    // #given the feed ids the BNB read API serves for markets 100 to 104
    const feeds = [
      "0x6de2f904a76a65d9c44155d61fa357669d6ee6469abbaaeaf73bbcd8418a1078",
      "0xcf5e14764dd3d3ab7d820693206845d921a3226525c616b9dba5320bdab93be2",
      "0x1b2edfd9a64a6c8a802a3191405700af3fa8ebf3635fe1d50e39d941e7b7a763",
      "0xb858949b043e2edba562c88eb1e3b12b44ecf7b3d33fe3b3a035ce6225b23fa1",
      "0x42c006f61660f8d0390db7160c56929c8dfd8e51309c37ede177916ad3108964",
    ];
    // #when each is looked up
    // #then it maps to the ticker it was created for
    expect(feeds.map(tickerForFeed)).toEqual(["TSLA", "NVDA", "CRCL", "MU", "NFLX"]);
  });

  test("names gold, oil and the S&P 500 by their feed", () => {
    // #given the feed ids deploy-private-chain.sh gives Base's xyz markets
    const feeds = ["GOLD", "CL", "SP500"].map((t) => keccak256(toBytes(`ROOQ:private-v1:${t}/USD`)));
    // #then each maps back to its ticker
    expect(feeds.map(tickerForFeed)).toEqual(["GOLD", "CL", "SP500"]);
  });

  test("ignores case in the feed id", () => {
    expect(tickerForFeed("0x6DE2F904A76A65D9C44155D61FA357669D6EE6469ABBAAEAF73BBCD8418A1078")).toBe("TSLA");
  });

  test("returns null for an unknown feed", () => {
    expect(tickerForFeed("0x" + "00".repeat(32))).toBeNull();
  });
});
