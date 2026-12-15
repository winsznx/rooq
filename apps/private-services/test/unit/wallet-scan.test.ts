import { beforeAll, describe, expect, test } from "bun:test";
import { addressOf, initCrypto, noteOutput, RECORD_FREE, type LockRecord } from "@rooq/private-sdk";
import { addressWindow, ShieldedWallet, type WalletRecord } from "../../src/lib/wallet";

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

describe("where a one-time address can have been paid", () => {
  const lock = (leaf: number) => ({ record: { ownerX: 1n } as LockRecord, leafIndex: leaf, commitment: BigInt(leaf) });

  test("skips an address whose quote was never consumed", () => {
    // #given a quote still open
    // #when its fate is unknown
    // #then nothing can have reached its address
    expect(addressWindow([lock(5)], () => null, 5)).toEqual({ kind: "none" });
  });

  test("checks only the release transaction for an expired, refunded quote", () => {
    expect(addressWindow([lock(5)], () => ({ tx: "0xrel", matched: false }), 5)).toEqual({ kind: "tx", tx: "0xrel" });
  });

  test("scans from the first lock once a quote was matched", () => {
    expect(addressWindow([lock(5)], () => ({ tx: "0xopen", matched: true }), 5)).toEqual({ kind: "from", leaf: 5 });
  });

  test("falls back to a full scan from first use when locks disagree", () => {
    const fates = [null, { tx: "0xrel", matched: false }];
    let i = 0;
    expect(addressWindow([lock(5), lock(9)], () => fates[i++]!, 5)).toEqual({ kind: "from", leaf: 5 });
  });
});

describe("scan with lock fates", () => {
  test("finds a release refund by its transaction and ignores the rest", async () => {
    await initCrypto();
    // #given a wallet whose address 0 quote was released in tx 0xrel, refunding a note at leaf 6
    const w = new ShieldedWallet(55555n, DEP);
    const addr = w.addressKeys(0);
    w.ownLocks = () => [{ record: { ownerX: addr.pk.x } as LockRecord, leafIndex: 2, commitment: 0n }];
    w.usedAddresses = () => ({ used: [addr], next: 1 });
    const mk = (leaf: number, tx: string) => { const o = noteOutput(DEP, ASSET, BigInt(leaf), BigInt(2000 + leaf), addressOf(addr)); return { leafIndex: leaf, kind: RECORD_FREE, commitment: o.commitment, ciphertext: o.ct, tx }; };
    const records = [mk(6, "0xrel"), mk(8, "0xother")];
    // #when it scans with the lock's fate
    const found = w.notes(records, [], 100, () => false, () => ({ tx: "0xrel", matched: false }));
    // #then only the refund in the release transaction counts
    expect(found.map((n) => n.leafIndex)).toEqual([6]);
  });
});
