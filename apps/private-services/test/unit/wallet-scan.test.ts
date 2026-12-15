import { beforeAll, describe, expect, test } from "bun:test";
import { addressOf, initCrypto, noteOutput, RECORD_FREE, type LockRecord } from "@rooq/private-sdk";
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
