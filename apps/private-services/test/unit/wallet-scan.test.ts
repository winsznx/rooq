import { beforeAll, describe, expect, test } from "bun:test";
import { addressOf, initCrypto, makerTerms, noteOutput, RECORD_FREE, type LockRecord } from "@rooq/private-sdk";
import { ShieldedWallet, type WalletRecord } from "../../src/lib/wallet";

const DEP = 77n;
const ASSET = 5n;

describe("the maker's wallet scan", () => {
  let w: ShieldedWallet;
  let note: (leaf: number, to: "main" | "addr" | "other", value: bigint) => WalletRecord;
  beforeAll(async () => {
    await initCrypto();
    w = new ShieldedWallet(123456789n, DEP);
    const other = new ShieldedWallet(987654321n, DEP);
    const addr = w.addressKeys(0);
    // The wallet's own lock naming address 0 sits at leaf 2, so address 0 is in use from there on.
    w.ownLocks = () => [{ record: { ownerX: addr.pk.x } as LockRecord, leafIndex: 2, commitment: 0n }];
    w.usedAddresses = () => ({ used: [addr], next: 1 });
    note = (leaf, to, value) => {
      const keys = to === "main" ? w.main : to === "addr" ? addr : other.main;
      const o = noteOutput(DEP, ASSET, value, BigInt(1000 + leaf), addressOf(keys));
      return { leafIndex: leaf, kind: RECORD_FREE, commitment: o.commitment, ciphertext: o.ct };
    };
  });

  test("finds notes for the main key and for a used one-time address", () => {
    // #given notes to the main key, to address 0 after its lock, and to someone else
    const records = [note(1, "main", 10n), note(3, "addr", 20n), note(4, "other", 99n), note(7, "addr", 30n)];
    // #when the wallet scans
    const found = w.notes(records, [], 100, () => false);
    // #then it finds exactly its own three notes
    expect(found.map((n) => `${n.leafIndex}:${n.value}`)).toEqual(["1:10", "3:20", "7:30"]);
  });

  test("picks up a new note on a later scan", () => {
    const records = [note(1, "main", 10n), note(3, "addr", 20n), note(4, "other", 99n), note(7, "addr", 30n), note(9, "addr", 40n)];
    expect(w.notes(records, [], 100, () => false).map((n) => n.leafIndex)).toEqual([1, 3, 7, 9]);
  });

  test("drops a note a reorg removed", () => {
    const records = [note(1, "main", 10n), note(3, "addr", 20n)];
    expect(w.notes(records, [], 100, () => false).map((n) => n.leafIndex)).toEqual([1, 3]);
  });
});

describe("scan that follows each quote on chain", () => {
  test("finds a release refund in the transaction that consumed the quote, and nothing elsewhere", async () => {
    await initCrypto();
    // #given address 0's quote, consumed in tx 0xrel, which refunded a note at leaf 6; a note at leaf 8 sits in another tx
    const w = new ShieldedWallet(55555n, DEP);
    const addr = w.addressKeys(0);
    const lockRecord = { ...makerTerms(1n, 20n, 10n ** 18n, 30n), asset: ASSET, amount: 1n, ownerAuth: 1n, ownerX: addr.pk.x, ownerY: addr.pk.y, expiry: 100n, recNonce: 9n, blind: 7n } as LockRecord;
    w.ownLocks = () => [{ record: lockRecord, leafIndex: 2, commitment: 0n }];
    w.usedAddresses = () => ({ used: [addr], next: 1 });
    const mk = (leaf: number, tx: string) => { const o = noteOutput(DEP, ASSET, BigInt(leaf), BigInt(2000 + leaf), addressOf(addr)); return { leafIndex: leaf, kind: RECORD_FREE, commitment: o.commitment, ciphertext: o.ct, tx }; };
    const records = [mk(6, "0xrel"), mk(8, "0xother")];
    // #when every nullifier lookup says it was consumed in 0xrel
    const found = w.notes(records, [], 100, () => false, () => "0xrel");
    // #then only the refund in that transaction is found
    expect(found.map((n) => n.leafIndex)).toEqual([6]);
  });

  test("skips an address whose quote was never consumed", async () => {
    await initCrypto();
    const w = new ShieldedWallet(66666n, DEP);
    const addr = w.addressKeys(0);
    const lockRecord = { ...makerTerms(1n, 20n, 10n ** 18n, 30n), asset: ASSET, amount: 1n, ownerAuth: 1n, ownerX: addr.pk.x, ownerY: addr.pk.y, expiry: 100n, recNonce: 9n, blind: 7n } as LockRecord;
    w.ownLocks = () => [{ record: lockRecord, leafIndex: 2, commitment: 0n }];
    w.usedAddresses = () => ({ used: [addr], next: 1 });
    const o = noteOutput(DEP, ASSET, 5n, 3000n, addressOf(addr));
    expect(w.notes([{ leafIndex: 6, kind: RECORD_FREE, commitment: o.commitment, ciphertext: o.ct, tx: "0xa" }], [], 100, () => false, () => null)).toEqual([]);
  });
});
