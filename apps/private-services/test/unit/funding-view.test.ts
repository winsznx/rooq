import { describe, expect, test } from "bun:test";
import { allFundingPage, fundingView, wantsCompact } from "../../src/lib/funding-view";
import type { FundingEvent } from "../../src/lib/ledger";

const epoch: FundingEvent = { market: 1n, index: 10n, asOf: 20n, dt: 30n, mark: 40n, head: 50n, consumed: 60n, ciphertext: [70n, 80n], block: 90n };

describe("funding epochs as the read API serves them", () => {
  test("the compact form keeps only what the web app reads", () => {
    // #given a stored epoch
    // #when it is served compact
    // #then only index, asOf, dt, mark and block remain
    expect(Object.keys(fundingView(epoch, true)).sort()).toEqual(["asOf", "block", "dt", "index", "mark"]);
  });

  test("the full form is unchanged for older clients", () => {
    const full = fundingView(epoch, false);
    expect([full.consumed, (full.ciphertext as string[]).length, typeof full.head]).toEqual([60n, 2, "string"]);
  });

  test("only fields=compact selects the compact form", () => {
    const asks = ["?fields=compact", "?fields=COMPACT", "?fields=compact,extra", ""].map((q) => wantsCompact(new URL(`http://x/v1/markets/1/funding${q}`)));
    expect(asks).toEqual([true, false, false, false]);
  });
});

describe("every market's funding in one list", () => {
  const events: FundingEvent[] = [1n, 2n, 1n, 3n, 2n].map((market, i) => ({ ...epoch, market, index: BigInt(i), block: BigInt(100 + i) }));

  test("returns epochs in chain order with their market, from a position", () => {
    // #given five epochs across three markets
    // #when a wallet that holds two asks from position 2
    const page = allFundingPage(events, 2, 10);
    // #then it gets the last three, each tagged with its market, and nothing further to page
    expect([page.items.map((e) => `${e.market}:${e.index}`), page.nextFrom, page.total]).toEqual([["1:2", "3:3", "2:4"], null, 5]);
  });

  test("pages by position", () => {
    const first = allFundingPage(events, 0, 2);
    const second = allFundingPage(events, first.nextFrom!, 2);
    expect([first.nextFrom, second.items.map((e) => e.index), second.nextFrom]).toEqual([2, [2n, 3n], 4]);
  });

  test("serves the compact form only", () => {
    expect(Object.keys(allFundingPage(events, 0, 1).items[0]!).sort()).toEqual(["asOf", "block", "dt", "index", "mark", "market"]);
  });

  test("a position past the end returns nothing", () => {
    expect(allFundingPage(events, 99, 10)).toEqual({ total: 5, items: [], nextFrom: null });
  });
});
