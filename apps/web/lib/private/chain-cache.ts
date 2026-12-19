import type { FundingEpoch, PairEnd, RecordRow, Spent, Unshield } from "./chain-state";
import type { ShieldedDeposit } from "@rooq/private-sdk";

/**
 * Public chain data kept on this device between visits, so a return visit reads only what's new. Everything here is the
 * same public data every visitor downloads; nothing private is stored. It is not trusted on the way back in: the tree is
 * checked against the chain's root and every record and deposit against its leaf, exactly as for a fresh download, and
 * a rebuilt tree verifies each path before a proof uses it.
 */

/** Bump when the stored shape changes; an older snapshot is then discarded and rebuilt. */
export const CHAIN_CACHE_SCHEMA = 1;

export interface ChainSnapshot {
  readonly schema: number;
  readonly key: string;
  readonly reorgs: number | null;
  readonly records: readonly RecordRow[];
  readonly recordsFrom: number;
  readonly deposits: readonly (ShieldedDeposit & { block: bigint })[];
  readonly depositsFrom: number;
  /** Null until an account has synced once and built the tree. */
  readonly treeLayers: readonly (readonly bigint[])[] | null;
  readonly logsFrom: bigint | null;
  readonly spent: ReadonlyMap<string, Spent>;
  readonly exits: ReadonlyMap<string, bigint>;
  readonly ends: ReadonlyMap<string, PairEnd>;
  readonly unshields: readonly Unshield[];
  readonly funding: ReadonlyMap<bigint, readonly FundingEpoch[]>;
  readonly folded: FoldedState;
}

export interface FoldedState {
  readonly ratios: ReadonlyMap<string, bigint>;
  readonly next: ReadonlyMap<bigint, bigint>;
  readonly stamps: ReadonlyMap<bigint, string>;
}

/** One snapshot per chain, deployment and record format, so a redeploy or a new record version never reads old data. */
export function cacheKey(chainId: number, deploymentId: bigint, recordVersion: number): string {
  return `chain:${chainId}:${deploymentId}:${recordVersion}`;
}

/**
 * The first row stored for each leaf. Snapshots saved before syncs ran one at a time can hold a row twice, which counts
 * a note twice in the balance and makes Combine pick it as both of its inputs.
 */
export function uniqueByLeaf<T extends { readonly leafIndex: number }>(rows: readonly T[]): T[] {
  const seen = new Set<number>();
  return rows.filter((r) => !seen.has(r.leafIndex) && seen.add(r.leafIndex));
}

const isMap = (v: unknown): v is Map<unknown, unknown> => v instanceof Map;

/** Shape check for whatever came out of storage. Anything unexpected means the snapshot is discarded, never patched. */
export function isSnapshot(v: unknown, key: string): v is ChainSnapshot {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  const folded = s.folded as Record<string, unknown> | null | undefined;
  return s.schema === CHAIN_CACHE_SCHEMA && s.key === key
    && (s.reorgs === null || typeof s.reorgs === "number")
    && Array.isArray(s.records) && Number.isInteger(s.recordsFrom) && (s.recordsFrom as number) >= 0
    && Array.isArray(s.deposits) && Number.isInteger(s.depositsFrom) && (s.depositsFrom as number) >= 0
    && (s.treeLayers === null || (Array.isArray(s.treeLayers) && s.treeLayers.every(Array.isArray)))
    && (s.logsFrom === null || typeof s.logsFrom === "bigint")
    && isMap(s.spent) && isMap(s.exits) && isMap(s.ends) && Array.isArray(s.unshields) && isMap(s.funding)
    && typeof folded === "object" && folded !== null && isMap(folded.ratios) && isMap(folded.next) && isMap(folded.stamps);
}

const DB = "rooq-chain-cache";
const STORE = "chain";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = act(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("IndexedDB request failed"));
    };
  }));
}

/** Null when there is no usable snapshot: missing, the wrong shape, or storage unavailable (private browsing, quota). */
export async function loadSnapshot(key: string): Promise<ChainSnapshot | null> {
  try {
    const v = await run<unknown>("readonly", (s) => s.get(key));
    if (v === undefined) return null;
    if (isSnapshot(v, key)) return v;
    await dropSnapshot(key);
    return null;
  } catch (error) {
    console.warn("rooq: chain cache not readable, loading from the network", error);
    return null;
  }
}

export async function saveSnapshot(snapshot: ChainSnapshot): Promise<void> {
  try {
    await run("readwrite", (s) => s.put(snapshot, snapshot.key));
  } catch (error) {
    console.warn("rooq: chain cache not saved", error);
  }
}

export async function dropSnapshot(key: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(key));
  } catch (error) {
    console.warn("rooq: chain cache not cleared", error);
  }
}

/** A short fingerprint of how far the data has come, so an unchanged sync doesn't rewrite the snapshot. */
export function progressMark(parts: readonly (string | number | bigint | null)[]): string {
  return parts.map((p) => (p === null ? "-" : p.toString())).join(":");
}

