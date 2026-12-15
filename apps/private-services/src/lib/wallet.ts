import { depositDerivation, deriveKeys, LOCK_CT_LEN, lockAddressKeys, openLock, RECORD_FREE, RECORD_LOCK, scanCreated, scanDeposits, type LockRecord, type OwnedNote, type ShieldedDeposit, type WalletKeys } from "@rooq/private-sdk";

export interface WalletRecord {
  readonly leafIndex: number;
  readonly kind: number;
  readonly commitment: bigint;
  readonly ciphertext: readonly bigint[];
}

export type SpendableNote = OwnedNote & { readonly keys: WalletKeys };

export interface OwnLock {
  readonly record: LockRecord;
  readonly leafIndex: number;
  readonly commitment: bigint;
}

/**
 * A shielded wallet rebuilt from a backup seed and public chain data (REC-02). Decrypt results are memoised by
 * commitment, so a rescan of current records only costs work for new records or newly discovered one-time addresses.
 */
export class ShieldedWallet {
  readonly main: WalletKeys;
  private readonly lockCache = new Map<bigint, LockRecord | null>();
  /** Notes found for each key, and how far through the record list that key has been checked. */
  private readonly found = new Map<bigint, OwnedNote[]>();
  private readonly scannedTo = new Map<bigint, number>();
  private readonly addressCache = new Map<number, WalletKeys>();

  constructor(
    readonly seed: bigint,
    readonly deployment: bigint,
    private readonly addressGap = 30,
  ) {
    this.main = deriveKeys(seed);
  }

  /** The wallet's own copies of its locks, encrypted to the main key at slot 0 (D-06). */
  ownLocks(records: readonly WalletRecord[]): OwnLock[] {
    const out: OwnLock[] = [];
    for (const r of records) {
      if (r.kind !== RECORD_LOCK) continue;
      let record = this.lockCache.get(r.commitment);
      if (record === undefined) {
        record = openLock(r.ciphertext.slice(0, LOCK_CT_LEN), this.main.encSk, this.deployment, r.commitment);
        this.lockCache.set(r.commitment, record);
      }
      if (record) out.push({ record, leafIndex: r.leafIndex, commitment: r.commitment });
    }
    return out;
  }

  addressKeys(index: number): WalletKeys {
    let keys = this.addressCache.get(index);
    if (!keys) {
      keys = lockAddressKeys(this.seed, index);
      this.addressCache.set(index, keys);
    }
    return keys;
  }

  /** One-time addresses this wallet has used, by index, and the next unused index. */
  usedAddresses(records: readonly WalletRecord[]): { readonly used: readonly WalletKeys[]; readonly next: number } {
    const payouts = new Set(this.ownLocks(records).map((l) => l.record.ownerX));
    const used: WalletKeys[] = [];
    let next = 0;
    for (let i = 0, misses = 0; misses < this.addressGap; i++) {
      const k = this.addressKeys(i);
      if (payouts.has(k.pk.x)) {
        used.push(k);
        next = i + 1;
        misses = 0;
      } else {
        misses++;
      }
    }
    return { used, next };
  }

  /**
   * Notes for one key among the free records, checking each record once per key ever. A one-time address can't be
   * paid before the wallet's own lock that names it is on chain, so its scan starts there (`from`), not at leaf 0:
   * without that, a busy maker re-checked every record against hundreds of addresses on each start.
   */
  private notesFor(keys: WalletKeys, free: readonly WalletRecord[], from: number): OwnedNote[] {
    const id = keys.pk.x;
    const have = this.found.get(id) ?? [];
    const start = Math.max(this.scannedTo.get(id) ?? 0, from);
    let last = start;
    for (const r of free) {
      if (r.leafIndex < start) continue;
      const n = scanCreated(keys, this.deployment, [{ firstLeafIndex: r.leafIndex, commitments: [r.commitment], ciphertexts: [r.ciphertext] }])[0];
      if (n) have.push(n);
      if (r.leafIndex + 1 > last) last = r.leafIndex + 1;
    }
    this.found.set(id, have);
    this.scannedTo.set(id, last);
    return have;
  }

  /** Spendable notes among current records, unspent and in the tree. */
  notes(records: readonly WalletRecord[], deposits: readonly ShieldedDeposit[], processed: number, isSpent: (nullifier: bigint) => boolean): SpendableNote[] {
    const mine: SpendableNote[] = scanDeposits(this.seed, this.main, this.deployment, deposits, undefined, depositDerivation(2, this.deployment)).map((n) => ({ ...n, keys: this.main }));
    const free = records.filter((r) => r.kind === RECORD_FREE);
    // A reorg can drop records this wallet already scanned: start over rather than keep a note that's no longer there.
    const byLeaf = new Map(free.map((r) => [r.leafIndex, r.commitment]));
    const lastLeaf = free.length > 0 ? free[free.length - 1]!.leafIndex + 1 : 0;
    for (const [id, notes] of this.found) {
      if ((this.scannedTo.get(id) ?? 0) > lastLeaf || notes.some((n) => byLeaf.get(n.leafIndex) !== n.commitment)) {
        this.found.clear();
        this.scannedTo.clear();
        break;
      }
    }
    const firstUse = new Map<bigint, number>();
    for (const l of this.ownLocks(records)) if (!firstUse.has(l.record.ownerX) || l.leafIndex < firstUse.get(l.record.ownerX)!) firstUse.set(l.record.ownerX, l.leafIndex);
    for (const keys of [this.main, ...this.usedAddresses(records).used]) {
      for (const n of this.notesFor(keys, free, keys === this.main ? 0 : firstUse.get(keys.pk.x) ?? 0)) mine.push({ ...n, keys });
    }
    return mine.filter((n) => n.value > 0n && n.leafIndex < processed && !isSpent(n.nullifier)).sort((a, b) => a.leafIndex - b.leafIndex);
  }
}
