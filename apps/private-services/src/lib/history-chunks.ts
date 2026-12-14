import { toHex32 } from "@rooq/private-sdk";
import { stringify } from "./http";
import type { LedgerDeposit, LedgerRecord } from "./ledger";

/**
 * Finished history in fixed blocks of leaf indices, so every wallet downloads the same few files and a CDN can keep them.
 * A block is served only once every leaf in it has been processed into the tree and every row in it is at least
 * FINAL_BLOCKS behind the synced head. The reorg count is part of the request: if a reorg ever rewrites history, the count
 * moves on, so no cached block from before it is asked for again. Wallets still check every row against the tree root.
 */
export const CHUNK_SIZE = 1024;
export const FINAL_BLOCKS = 64n;
export const CHUNK_KINDS = ["records", "deposits", "leaves"] as const;
export type ChunkKind = (typeof CHUNK_KINDS)[number];

export interface ChunkSource {
  readonly records: readonly LedgerRecord[];
  readonly deposits: readonly LedgerDeposit[];
  readonly processed: number;
  readonly syncedBlock: bigint | null;
  readonly reorgs: number;
  leaf(index: number): bigint | undefined;
}

export type ChunkResult = { readonly ok: true; readonly body: string } | { readonly ok: false; readonly status: 404 | 409; readonly reason: string };

const inRange = <T extends { leafIndex: number }>(rows: readonly T[], lo: number, hi: number): T[] => {
  let i = rows.findIndex((r) => r.leafIndex >= lo);
  if (i < 0) return [];
  const out: T[] = [];
  for (; i < rows.length && rows[i]!.leafIndex < hi; i++) out.push(rows[i]!);
  return out;
};

/** Builds a block's response body, or says why it can't be served yet. Bodies are remembered until the reorg count moves. */
export class HistoryChunks {
  private readonly bodies = new Map<string, string>();
  private reorgsSeen = -1;

  constructor(private readonly source: () => ChunkSource) {}

  get(kind: ChunkKind, chunk: number, reorgs: number): ChunkResult {
    const s = this.source();
    if (reorgs !== s.reorgs) return { ok: false, status: 409, reason: "REORG_COUNT_CHANGED" };
    if (s.reorgs !== this.reorgsSeen) {
      this.bodies.clear();
      this.reorgsSeen = s.reorgs;
    }
    const key = `${kind}:${chunk}`;
    const cached = this.bodies.get(key);
    if (cached !== undefined) return { ok: true, body: cached };
    const lo = chunk * CHUNK_SIZE;
    const hi = lo + CHUNK_SIZE;
    if (hi > s.processed || s.syncedBlock === null) return { ok: false, status: 404, reason: "NOT_FINAL" };
    const records = inRange(s.records, lo, hi);
    const deposits = inRange(s.deposits, lo, hi);
    const newest = [...records, ...deposits].reduce((m, r) => (r.block > m ? r.block : m), 0n);
    if (newest > s.syncedBlock - FINAL_BLOCKS) return { ok: false, status: 404, reason: "NOT_FINAL" };
    let body: unknown;
    if (kind === "records") body = { chunk, size: CHUNK_SIZE, items: records.map((r) => ({ leafIndex: r.leafIndex, kind: r.kind, commitment: toHex32(r.commitment), ciphertext: r.ciphertext.map(toHex32), block: r.block })) };
    else if (kind === "deposits") body = { chunk, size: CHUNK_SIZE, items: deposits.map((d) => ({ leafIndex: d.leafIndex, asset: toHex32(d.asset), amount: d.amount, inner: toHex32(d.inner), block: d.block })) };
    else {
      const leaves: string[] = [];
      for (let i = lo; i < hi; i++) leaves.push(toHex32(s.leaf(i) ?? 0n));
      body = { chunk, size: CHUNK_SIZE, from: lo, leaves };
    }
    const text = stringify(body);
    this.bodies.set(key, text);
    return { ok: true, body: text };
  }
}

/** Long-lived and shared: a served block never changes for its reorg count. */
export const IMMUTABLE = "public, max-age=31536000, s-maxage=31536000, immutable";
