import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hex, Log } from "viem";
import { LedgerStore, type StoredRange } from "../../src/lib/ledger-store";

const START = 100n;
const hash = (n: bigint): Hex => `0x${n.toString(16).padStart(64, "0")}`;

function log(block: bigint, index = 0): Log {
  return {
    address: "0x00000000000000000000000000000000000000aa", topics: [hash(0xfeedn), hash(block)], data: "0x1234", blockNumber: block, blockHash: hash(block),
    transactionHash: hash(block * 1000n + BigInt(index)), transactionIndex: 0, logIndex: index, removed: false,
  };
}

function range(from: bigint, to: bigint, blocks: bigint[] = []): StoredRange {
  return { from, to, toHash: hash(to), logs: blocks.map((b, i) => log(b, i)) };
}

describe("LedgerStore", () => {
  const dirs: string[] = [];
  const open = (identity = "46630:0xpool:100:7"): { store: LedgerStore; file: string } => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-store-"));
    dirs.push(dir);
    const file = join(dir, "read-api.ledger.jsonl");
    return { store: new LedgerStore(file, identity), file };
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  test("replays the ranges that held logs and resumes at the last synced block", () => {
    // #given ranges with logs, then an empty poll
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n, [120n, 150n]));
    store.append(range(200n, 299n));
    store.append(range(300n, 399n, [301n]));
    store.append(range(400n, 450n));
    // #when another process opens the same file
    const loaded = new LedgerStore(file, "46630:0xpool:100:7").load(START);
    // #then it gets every log back, with bigints intact, and the newest cursor
    expect({ logs: loaded.ranges.flatMap((r) => r.logs), cursor: loaded.cursor }).toEqual({ logs: [log(120n, 0), log(150n, 1), log(301n, 0)], cursor: { n: 450n, hash: hash(450n) } });
  });

  test("writes nothing to the log file for an empty poll", () => {
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n));
    expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
  });

  test("discards a file written for another deployment", () => {
    // #given a store with data for one deployment
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    // #when it is opened for a redeployed pool
    const loaded = new LedgerStore(file, "46630:0xother:100:8").load(START);
    // #then nothing is replayed
    expect(loaded).toEqual({ ranges: [], cursor: null });
  });

  test("stops at a line cut short by a crash and resumes from the last whole range", () => {
    // #given a torn final write and a cursor that was never written for it
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    appendFileSync(file, '{"from":"200","to":"29');
    writeFileSync(`${file}.cursor`, "");
    // #when it loads
    const loaded = store.load(START);
    // #then the whole range survives and the cursor falls back to its end
    expect({ ranges: loaded.ranges.length, cursor: loaded.cursor }).toEqual({ ranges: 1, cursor: { n: 199n, hash: hash(199n) } });
  });

  test("does not trust a cursor written past a torn line", () => {
    // #given a torn range followed by a cursor that claims it was synced
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    appendFileSync(file, '{"from":"200","to":"29');
    writeFileSync(`${file}.cursor`, JSON.stringify({ n: "299", hash: hash(299n) }));
    // #when it loads
    // #then it resumes after the last whole range, so the torn range is fetched again
    expect(store.load(START).cursor).toEqual({ n: 199n, hash: hash(199n) });
  });

  test("appends cleanly after recovering from a torn line", () => {
    // #given a store recovered from a torn write
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    appendFileSync(file, '{"from":"200","to":"29');
    store.load(START);
    // #when the next range is written
    store.append(range(200n, 299n, [250n]));
    // #then both ranges read back
    expect(new LedgerStore(file, "46630:0xpool:100:7").load(START).ranges.flatMap((r) => r.logs.map((l) => l.blockNumber))).toEqual([150n, 250n]);
  });

  test("ignores a cursor behind the stored ranges", () => {
    const { store, file } = open();
    store.load(START);
    store.append(range(100n, 299n, [250n]));
    writeFileSync(`${file}.cursor`, JSON.stringify({ n: "150", hash: hash(150n) }));
    expect(store.load(START).cursor).toEqual({ n: 299n, hash: hash(299n) });
  });

  test("truncates to a fork point inside a range, keeping its earlier logs", () => {
    // #given logs on both sides of block 260
    const { store } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    store.append(range(200n, 299n, [220n, 280n]));
    store.append(range(300n, 399n, [350n]));
    // #when a reorg rolls back to block 260
    store.truncate({ n: 260n, hash: hash(260n) }, START);
    const loaded = store.load(START);
    // #then only logs at or below 260 remain and the cursor is the fork point
    expect({ blocks: loaded.ranges.flatMap((r) => r.logs.map((l) => l.blockNumber)), cursor: loaded.cursor }).toEqual({ blocks: [150n, 220n], cursor: { n: 260n, hash: hash(260n) } });
  });

  test("clears everything for a full rebuild", () => {
    const { store } = open();
    store.load(START);
    store.append(range(100n, 199n, [150n]));
    store.truncate(null, START);
    expect(store.load(START)).toEqual({ ranges: [], cursor: null });
  });
});
