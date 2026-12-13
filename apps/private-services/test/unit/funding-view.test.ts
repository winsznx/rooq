import { describe, expect, test } from "bun:test";
import { fundingView, wantsCompact } from "../../src/lib/funding-view";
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
