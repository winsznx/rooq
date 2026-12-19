import { describe, expect, it } from "vitest";
import { newestFirst } from "@/components/private/competition";
import type { PositionView } from "@/lib/private/types";

const closed = (id: string, block: bigint | null): PositionView => ({
  id, side: "taker", status: "closed", market: 1n, asset: "0x", isShort: false, size: 1n, entry: 1n, closeSpreadBps: 0n, fundingIndex: 0n, takerMargin: 1n, makerMargin: 1n,
  fundingDebt: 0n, debtByTaker: false, versions: 1, funding: [], exitMatureAt: null, gate: null, outcome: { payout: 1n, mark: 1n, mode: 0n, block, tx: null },
});

describe("trades to enter", () => {
  it("lists the latest close first, with one still being read above it", () => {
    const order = newestFirst([closed("old", 10n), closed("latest", 30n), closed("reading", null), closed("middle", 20n)]);
    expect(order.map((p) => p.id)).toEqual(["reading", "latest", "middle", "old"]);
  });
});
