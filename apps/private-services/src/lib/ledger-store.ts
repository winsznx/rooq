import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Hex, Log } from "viem";

/** A synced block range and the logs it held, in chain order. */
export interface StoredRange {
  readonly from: bigint;
  readonly to: bigint;
  readonly toHash: Hex;
  readonly logs: readonly Log[];
}

export interface StoredCursor {
  readonly n: bigint;
  readonly hash: Hex;
}

export interface StoredLedger {
  readonly ranges: StoredRange[];
  readonly cursor: StoredCursor | null;
}

interface RawLog {
  readonly address: Hex;
  readonly topics: readonly Hex[];
  readonly data: Hex;
  readonly blockNumber: string;
  readonly blockHash: Hex;
  readonly transactionHash: Hex;
  readonly transactionIndex: number;
  readonly logIndex: number;
}

interface RawRange {
  readonly from: string;
  readonly to: string;
  readonly toHash: Hex;
  readonly logs: readonly RawLog[];
}

const VERSION = 1;

/**
 * What the Ledger has read from chain, on disk, so a restart resumes from its cursor instead of rescanning from the
 * deployment block. Ranges that held logs are appended to `<file>`; the cursor (the last synced block and its hash) is
 * replaced in `<file>.cursor` on every sync, so empty polls cost one small write and the log file only grows with
 * events. The first line names the deployment, and a file written for another one is discarded.
 *
 * Everything here is public chain data, and the chain stays the authority: the Ledger re-checks the stored cursor's
 * hash on its first sync and rolls back through `truncate` if that block was reorged away.
 */
export class LedgerStore {
  private readonly cursorFile: string;

  constructor(
    private readonly file: string,
    private readonly identity: string,
  ) {
    this.cursorFile = `${file}.cursor`;
    mkdirSync(dirname(file), { recursive: true });
  }

  /**
   * Ranges in order and the cursor. Stops at the first line that doesn't parse or doesn't follow the one before it (a
   * write cut short by a crash), and drops the cursor if it is behind the ranges or starts before `startBlock`.
   */
  load(startBlock: bigint): StoredLedger {
    if (!existsSync(this.file)) return this.fresh();
    const lines = readFileSync(this.file, "utf8").split("\n");
    if (!this.headerMatches(lines[0])) return this.fresh();
    const ranges: StoredRange[] = [];
    let next = startBlock;
    let torn = false;
    for (const line of lines.slice(1)) {
      if (line === "") continue;
      const range = parseRange(line);
      if (!range || range.from < next || range.to < range.from) {
        torn = true;
        break;
      }
      ranges.push(range);
      next = range.to + 1n;
    }
    const last = ranges.at(-1);
    const lastEnd: StoredCursor | null = last ? { n: last.to, hash: last.toHash } : null;
    // A line that doesn't parse is a write cut short. The cursor file may be past it, so trust only whole ranges, and
    // rewrite the file without the broken line so the next append can't land on the end of it.
    if (torn) {
      this.rewrite(ranges, lastEnd);
      return { ranges, cursor: lastEnd };
    }
    const cursor = this.readCursor();
    if (cursor && cursor.n >= (last?.to ?? startBlock - 1n) && cursor.n >= startBlock) return { ranges, cursor };
    return { ranges, cursor: lastEnd };
  }

  /** Records one synced range: its logs, if any, then the cursor it leaves. */
  append(range: StoredRange): void {
    if (range.logs.length > 0) appendFileSync(this.file, `${JSON.stringify(rawRange(range))}\n`);
    this.writeCursor({ n: range.to, hash: range.toHash });
  }

  /**
   * After a rollback: keeps what is at or below `cursor` and rewrites both files. A range that straddles it keeps its
   * earlier logs and ends at the cursor. Null clears everything, for a full rebuild.
   */
  truncate(cursor: StoredCursor | null, startBlock: bigint): void {
    const kept: StoredRange[] = [];
    if (cursor) {
      for (const r of this.load(startBlock).ranges) {
        if (r.from > cursor.n) break;
        kept.push(r.to <= cursor.n ? r : { from: r.from, to: cursor.n, toHash: cursor.hash, logs: r.logs.filter((l) => l.blockNumber !== null && l.blockNumber <= cursor.n) });
      }
    }
    this.rewrite(kept, cursor);
  }

  /** Empties the store, for a full rebuild. */
  reset(): void {
    this.rewrite([], null);
  }

  /**
   * The cursor goes first: a crash between the two writes then leaves a cursor behind the ranges, which `load` already
   * treats as the end of the last range, never one ahead of data that is gone.
   */
  private rewrite(ranges: readonly StoredRange[], cursor: StoredCursor | null): void {
    if (cursor) this.writeCursor(cursor);
    else atomicWrite(this.cursorFile, "");
    const body = [this.header(), ...ranges.filter((r) => r.logs.length > 0).map((r) => JSON.stringify(rawRange(r)))].join("\n");
    atomicWrite(this.file, `${body}\n`);
  }

  private fresh(): StoredLedger {
    atomicWrite(this.file, `${this.header()}\n`);
    atomicWrite(this.cursorFile, "");
    return { ranges: [], cursor: null };
  }

  private header(): string {
    return JSON.stringify({ v: VERSION, identity: this.identity });
  }

  private headerMatches(line: string | undefined): boolean {
    try {
      const h = JSON.parse(line ?? "") as { v?: unknown; identity?: unknown };
      return h.v === VERSION && h.identity === this.identity;
    } catch {
      return false;
    }
  }

  private readCursor(): StoredCursor | null {
    if (!existsSync(this.cursorFile)) return null;
    try {
      const c = JSON.parse(readFileSync(this.cursorFile, "utf8")) as { n?: unknown; hash?: unknown };
      if (typeof c.n !== "string" || !/^\d+$/.test(c.n) || typeof c.hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(c.hash)) return null;
      return { n: BigInt(c.n), hash: c.hash as Hex };
    } catch {
      return null;
    }
  }

  private writeCursor(cursor: StoredCursor): void {
    atomicWrite(this.cursorFile, JSON.stringify({ n: cursor.n.toString(), hash: cursor.hash }));
  }
}

function atomicWrite(file: string, body: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, body);
  renameSync(tmp, file);
}

function rawRange(range: StoredRange): RawRange {
  return {
    from: range.from.toString(),
    to: range.to.toString(),
    toHash: range.toHash,
    logs: range.logs.map((l) => ({
      address: l.address, topics: l.topics as readonly Hex[], data: l.data, blockNumber: String(l.blockNumber), blockHash: l.blockHash as Hex,
      transactionHash: l.transactionHash as Hex, transactionIndex: l.transactionIndex ?? 0, logIndex: l.logIndex ?? 0,
    })),
  };
}

function parseRange(line: string): StoredRange | null {
  try {
    const r = JSON.parse(line) as RawRange;
    return {
      from: BigInt(r.from),
      to: BigInt(r.to),
      toHash: r.toHash,
      logs: r.logs.map((l) => ({ ...l, topics: [...l.topics] as Log["topics"], blockNumber: BigInt(l.blockNumber), removed: false })),
    };
  } catch {
    return null;
  }
}
