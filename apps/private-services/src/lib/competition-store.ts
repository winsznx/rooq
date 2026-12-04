import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Database } from "bun:sqlite";

/**
 * Trading competition entries, one row per proven trade. Kept in its own file, apart from the analytics chain tables,
 * so a chain re-index never touches entries. A trade is its receipt nullifier: the same trade can't be entered twice,
 * by anyone, under any handle.
 */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE entries (
     receipt_nf TEXT PRIMARY KEY,
     competition TEXT NOT NULL,
     handle TEXT NOT NULL,
     chain_id INTEGER NOT NULL,
     return_bps INTEGER NOT NULL,
     margin TEXT,
     pnl TEXT,
     market TEXT,
     receipt TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX entries_by_competition ON entries (competition, handle);`,
];

export interface Entry {
  readonly receiptNf: string;
  readonly competition: string;
  readonly handle: string;
  readonly chainId: number;
  readonly returnBps: number;
  readonly margin: string | null;
  readonly pnl: string | null;
  readonly market: string | null;
  readonly receipt: string;
  readonly createdAt: number;
}

interface EntryRow {
  receipt_nf: string;
  competition: string;
  handle: string;
  chain_id: number;
  return_bps: number;
  margin: string | null;
  pnl: string | null;
  market: string | null;
  receipt: string;
  created_at: number;
}

const fromRow = (r: EntryRow): Entry => ({
  receiptNf: r.receipt_nf, competition: r.competition, handle: r.handle, chainId: r.chain_id, returnBps: r.return_bps,
  margin: r.margin, pnl: r.pnl, market: r.market, receipt: r.receipt, createdAt: r.created_at,
});

export class CompetitionStore {
  private readonly db: Database;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA synchronous = NORMAL");
    this.db.run("PRAGMA busy_timeout = 5000");
    const version = this.db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
    for (let i = version; i < MIGRATIONS.length; i++) {
      this.db.transaction(() => {
        this.db.run(MIGRATIONS[i]!);
        this.db.run(`PRAGMA user_version = ${i + 1}`);
      })();
    }
  }

  close(): void {
    this.db.close();
  }

  /** False when this trade is already entered, in this or any other competition. */
  add(e: Entry): boolean {
    const r = this.db
      .query("INSERT OR IGNORE INTO entries (receipt_nf, competition, handle, chain_id, return_bps, margin, pnl, market, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(e.receiptNf, e.competition, e.handle, e.chainId, e.returnBps, e.margin, e.pnl, e.market, e.receipt, e.createdAt);
    return r.changes === 1;
  }

  entries(competition: string): Entry[] {
    return this.db.query<EntryRow, [string]>("SELECT * FROM entries WHERE competition = ? ORDER BY created_at, receipt_nf").all(competition).map(fromRow);
  }
}
