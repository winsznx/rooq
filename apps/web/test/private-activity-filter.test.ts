import { describe, expect, it } from "vitest";
import { filterOf, matchesFilter } from "../lib/private/activity-filter";
import type { ActivityEntry, ActivityKind } from "../lib/private/types";

const entry = (kind: ActivityKind, role?: "taker" | "maker"): ActivityEntry => ({ id: kind, icons: [], kind, role, title: "", detail: "", block: null, tx: null, fields: [], receipts: [] });

describe("activity filters", () => {
  it("puts a maker fill under Backed, not Opened", () => {
    // #given an open the account backed as the maker
    // #when it is filed
    // #then it lands in Backed
    expect(filterOf(entry("open", "maker"))).toBe("backed");
  });

  it("puts a taker open under Opened", () => {
    expect(filterOf(entry("open", "taker"))).toBe("opened");
  });

  it("groups closes and liquidations under Closed", () => {
    expect([entry("close"), entry("liquidated"), entry("forced")].map(filterOf)).toEqual(["closed", "closed", "closed"]);
  });

  it("keeps swaps out of every tab but All", () => {
    const swap = entry("swap");
    expect([matchesFilter(swap, "all"), matchesFilter(swap, "opened"), matchesFilter(swap, "funds")]).toEqual([true, false, false]);
  });
});
