import { describe, expect, it } from "vitest";
import { uniqueByLeaf } from "../lib/private/chain-cache";
import { pageEach } from "../lib/private/paging";
import { oneAtATime } from "../lib/private/serial";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** The shape of ChainState.sync: read from where the last sync stopped, then append. */
function ledger(served: number) {
  const rows: { leafIndex: number }[] = [];
  let from = 0;
  const sync = () => pageEach(async (cursor) => {
    await tick();
    return { items: Array.from({ length: served - cursor }, (_, i) => ({ leafIndex: cursor + i })), nextFrom: null };
  }, from, (items) => {
    rows.push(...items);
    from = items.at(-1)!.leafIndex + 1;
  });
  return { rows, sync };
}

describe("syncs that overlap", () => {
  it("add each record once when the timer and an order sync together", async () => {
    const { rows, sync } = ledger(3);
    const serial = oneAtATime(sync);
    await Promise.all([serial(), serial()]);
    expect(rows.map((r) => r.leafIndex)).toEqual([0, 1, 2]);
  });

  it("report a failure to its own caller and still run the next", async () => {
    let calls = 0;
    const run = oneAtATime(async () => {
      calls++;
      if (calls === 1) throw new Error("read failed");
    });
    const [first, second] = await Promise.allSettled([run(), run()]);
    expect([first.status, second.status, calls]).toEqual(["rejected", "fulfilled", 2]);
  });
});

describe("a snapshot saved with a record twice", () => {
  it("is read back with the record once", () => {
    expect(uniqueByLeaf([{ leafIndex: 4 }, { leafIndex: 7 }, { leafIndex: 4 }, { leafIndex: 7 }])).toEqual([{ leafIndex: 4 }, { leafIndex: 7 }]);
  });
});
