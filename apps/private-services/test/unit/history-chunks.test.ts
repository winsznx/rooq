import { describe, expect, test } from "bun:test";
import { CHUNK_SIZE, FINAL_BLOCKS, HistoryChunks, type ChunkSource } from "../../src/lib/history-chunks";
import type { LedgerDeposit, LedgerRecord } from "../../src/lib/ledger";

function source(over: Partial<ChunkSource> = {}): ChunkSource {
  const records: LedgerRecord[] = [];
  const deposits: LedgerDeposit[] = [];
  for (let i = 0; i < CHUNK_SIZE * 2 + 10; i++) {
    if (i % 4 === 0) deposits.push({ leafIndex: i, asset: 1n, amount: 5n, inner: BigInt(i), block: BigInt(i) });
    else records.push({ leafIndex: i, kind: 1, commitment: BigInt(i), ciphertext: [1n], block: BigInt(i), tx: "0x00" });
  }
  return { records, deposits, processed: CHUNK_SIZE * 2 + 10, syncedBlock: 100_000n, reorgs: 0, leaf: (i) => BigInt(i + 1), ...over };
}

describe("finished history served in shared blocks", () => {
  test("a block holds exactly its range of leaf indices", () => {
    // #given a ledger with two full blocks processed
    const r = new HistoryChunks(() => source()).get("records", 1, 0);
    // #then block 1 holds only records with leaf index 1024..2047
    if (!r.ok) throw new Error(r.reason);
    const idx = (JSON.parse(r.body) as { items: { leafIndex: number }[] }).items.map((x) => x.leafIndex);
    expect([idx[0], idx.at(-1), idx.every((i) => i >= CHUNK_SIZE && i < CHUNK_SIZE * 2)]).toEqual([CHUNK_SIZE + 1, CHUNK_SIZE * 2 - 1, true]);
  });

  test("a block whose leaves aren't all processed isn't served", () => {
    const r = new HistoryChunks(() => source()).get("records", 2, 0);
    expect(r).toEqual({ ok: false, status: 404, reason: "NOT_FINAL" });
  });

  test("a block with rows too close to the head isn't served", () => {
    const r = new HistoryChunks(() => source({ syncedBlock: BigInt(CHUNK_SIZE) + FINAL_BLOCKS - 2n })).get("records", 0, 0);
    expect(r.ok).toBe(false);
  });

  test("a request for an old reorg count is refused", () => {
    const r = new HistoryChunks(() => source({ reorgs: 3 })).get("leaves", 0, 2);
    expect(r).toEqual({ ok: false, status: 409, reason: "REORG_COUNT_CHANGED" });
  });

  test("a reorg drops remembered blocks", () => {
    // #given a block built at reorg count 0
    let s = source();
    const chunks = new HistoryChunks(() => s);
    const before = chunks.get("leaves", 0, 0);
    // #when a reorg changes the leaves and the count
    s = source({ reorgs: 1, leaf: (i) => BigInt(i + 999) });
    const after = chunks.get("leaves", 0, 1);
    // #then the new block is built from the new leaves
    if (!before.ok || !after.ok) throw new Error("expected both blocks");
    expect(after.body).not.toBe(before.body);
  });

  test("leaves and deposits blocks cover the same range", () => {
    const c = new HistoryChunks(() => source());
    const leaves = c.get("leaves", 0, 0);
    const deps = c.get("deposits", 0, 0);
    if (!leaves.ok || !deps.ok) throw new Error("expected both blocks");
    const l = JSON.parse(leaves.body) as { from: number; leaves: string[] };
    const d = JSON.parse(deps.body) as { items: { leafIndex: number }[] };
    expect([l.from, l.leaves.length, d.items.every((x) => x.leafIndex < CHUNK_SIZE)]).toEqual([0, CHUNK_SIZE, true]);
  });
});
