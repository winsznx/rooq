import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Database } from "bun:sqlite";

/**
 * Faucet claims, kept only as long as the cooldown needs them. The client network key is stored as a salted hash, so the
 * file never holds a raw IP, and rows older than the cooldown are pruned on every claim.
 */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE claims (
     address TEXT NOT NULL,
     client_hash TEXT NOT NULL,
     tx TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   CREATE INDEX claims_by_address ON claims (address, at);
   CREATE INDEX claims_by_client ON claims (client_hash, at);`,
];

export class FaucetStore {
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

  /** The latest claim time for this address or this client, whichever is later; null when neither has claimed. */
  lastClaimAt(address: string, clientHash: string): number | null {
    const row = this.db
      .query<{ at: number | null }, [string, string]>("SELECT MAX(at) AS at FROM claims WHERE address = ? OR client_hash = ?")
      .get(address, clientHash);
    return row?.at ?? null;
  }

  record(address: string, clientHash: string, tx: string, at: number): void {
    this.db.query("INSERT INTO claims (address, client_hash, tx, at) VALUES (?, ?, ?, ?)").run(address, clientHash, tx, at);
  }

  prune(before: number): void {
    this.db.query("DELETE FROM claims WHERE at < ?").run(before);
  }
}
