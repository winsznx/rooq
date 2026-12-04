import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkTradeReceipt, competitionStatement, decodeTradeReceiptPublic, deriveKeys, initCrypto, MerkleTree, noteCommitment, noteInner,
  outputRho, ownerTag, pairCommitment, Prover, recNullifier, toHex32, tradeReceipt, tradeReceiptWitness, type Disclosure,
  type PairRecord, type TradeReceiptCheckDeps,
} from "../src";
import { circuit } from "./helpers";

const DEPLOYMENT = 31337n;
const WAD = 10n ** 18n;
const USDG = 1_000_000n;
const ALL: Disclosure = { market: true, side: true, size: true, entry: true, margin: true, pnl: true, returnOnMargin: true };
const RETURN_ONLY: Disclosure = { market: false, side: false, size: false, entry: false, margin: false, pnl: false, returnOnMargin: true };

let prover: Prover;

beforeAll(async () => {
  await initCrypto();
  prover = await Prover.create(circuit("trade_receipt"));
}, 120_000);

afterAll(async () => {
  await prover.destroy();
});

/** A long of 4 at 250 with 100 USDG margin, closed for `payout`, the position at leaf 3 and its payout note at leaf 9. */
function ended(payout: bigint) {
  const taker = deriveKeys(11n);
  const maker = deriveKeys(22n);
  const pair: PairRecord = {
    market: 1n, asset: 0xa0n, isShort: 0n, size: 4n * WAD, entry: 250n * WAD, fundingIndex: 1n << 128n, closeSpread: 30n,
    fundingDebt: 0n, debtByTaker: 0n, lastReduce: 0n, updatedAt: 1_700_000_000n, takerMargin: 100n * USDG, makerMargin: 200n * USDG,
    takerAuth: taker.auth, takerX: taker.pk.x, takerY: taker.pk.y, makerAuth: maker.auth, makerX: maker.pk.x, makerY: maker.pk.y,
    recNonce: 5n, blind: 6n,
  };
  const cm = pairCommitment(DEPLOYMENT, pair);
  const nf = recNullifier(cm, pair.recNonce);
  const blind = 77n;
  const payoutCm = noteCommitment(DEPLOYMENT, pair.asset, payout, noteInner(ownerTag({ auth: taker.auth, pk: taker.pk }), outputRho(nf, 0n, 0), blind));
  const tree = new MerkleTree();
  for (let i = 0; i < 12; i++) tree.insert(i === 3 ? cm : i === 9 ? payoutCm : BigInt(1000 + i));
  return { tree, position: { pair, pairLeafIndex: 3, sk: taker.sk, payout: { value: payout, blind, leafIndex: 9 } }, maker };
}

function deps(tree: MerkleTree, extra: Partial<TradeReceiptCheckDeps> = {}): TradeReceiptCheckDeps {
  return {
    chainId: 31337, deploymentId: DEPLOYMENT, rootKnown: (r) => Promise.resolve(r === tree.root()),
    verifyProof: (proof, publicInputs) => prover.verify({ proof, publicInputs: [...publicInputs] }), ...extra,
  };
}

describe("trade receipts", () => {
  it("proves a winning close and shows exactly the chosen fields", async () => {
    // #given a closed long that paid out 130 USDG on 100 margin
    const { tree, position } = ended(130n * USDG);
    const statement = competitionStatement("round-1", "@Alice");
    // #when the taker proves it showing everything
    const w = tradeReceiptWitness({ deployment: DEPLOYMENT, position, tree, disclosure: ALL, statement, minLeaf: 2 });
    const proof = await prover.prove(w.inputs);
    const receipt = tradeReceipt(31337, DEPLOYMENT, proof.proof, proof.publicInputs);
    const checked = await checkTradeReceipt(receipt, deps(tree, { statement, minLeaf: 2n }));
    // #then it verifies and reads back +30 USDG, +30.00%, long 4 at 250
    expect(checked.ok && { pnl: checked.result.pnl, ret: checked.result.returnBps, isShort: checked.result.isShort, size: checked.result.size, entry: checked.result.entry })
      .toEqual({ pnl: 30n * USDG, ret: 3000n, isShort: false, size: 4n * WAD, entry: 250n * WAD });
  }, 120_000);

  it("hides everything but the return, and a loss stays negative", async () => {
    const { tree, position } = ended(87_654_321n);
    const statement = competitionStatement("round-1", "bob");
    const proof = await prover.prove(tradeReceiptWitness({ deployment: DEPLOYMENT, position, tree, disclosure: RETURN_ONLY, statement }).inputs);
    const r = decodeTradeReceiptPublic(proof.publicInputs);
    expect([r.returnBps, r.pnl, r.size, r.entry, r.market, r.isShort, r.margin]).toEqual([-1234n, null, null, null, null, null, null]);
  }, 120_000);

  it("fails verification when the statement, a shown field or the root is changed", async () => {
    // #given a valid receipt made for alice
    const { tree, position } = ended(130n * USDG);
    const statement = competitionStatement("round-1", "alice");
    const proof = await prover.prove(tradeReceiptWitness({ deployment: DEPLOYMENT, position, tree, disclosure: RETURN_ONLY, statement }).inputs);
    const receipt = tradeReceipt(31337, DEPLOYMENT, proof.proof, proof.publicInputs);
    const swap = (i: number, v: bigint) => ({ ...receipt, publicInputs: receipt.publicInputs.map((x, j) => (j === i ? toHex32(v) : x)) });
    // #when someone presents it as mallory, inflates the return, or points it at another root
    const results = await Promise.all([
      checkTradeReceipt(receipt, deps(tree, { statement: competitionStatement("round-1", "mallory") })),
      checkTradeReceipt(swap(3, competitionStatement("round-1", "mallory")), deps(tree)),
      checkTradeReceipt(swap(14, 9000n), deps(tree)),
      checkTradeReceipt(receipt, { ...deps(tree), rootKnown: () => Promise.resolve(false) }),
      checkTradeReceipt(receipt, deps(tree, { statement: competitionStatement("round-1", "@ALICE ") })),
    ]);
    // #then each is refused for the right reason, and alice's own handle still passes in any case or with "@"
    expect(results.map((c) => (c.ok ? "ok" : c.reason))).toEqual(["WRONG_STATEMENT", "BAD_PROOF", "BAD_PROOF", "UNKNOWN_ROOT", "ok"]);
  }, 240_000);

  it("gives the same receipt nullifier for the same position and a different one for another position", () => {
    const a = ended(130n * USDG);
    const s1 = competitionStatement("round-1", "alice");
    const s2 = competitionStatement("round-1", "alice2");
    const first = tradeReceiptWitness({ deployment: DEPLOYMENT, position: a.position, tree: a.tree, disclosure: RETURN_ONLY, statement: s1 });
    const again = tradeReceiptWitness({ deployment: DEPLOYMENT, position: a.position, tree: a.tree, disclosure: ALL, statement: s2 });
    const other = ended(120n * USDG);
    const third = tradeReceiptWitness({ deployment: DEPLOYMENT, position: { ...other.position, pair: { ...other.position.pair, recNonce: 6n } }, tree: rebuild(other.position.pair, 6n, 120n * USDG), disclosure: RETURN_ONLY, statement: s1 });
    expect([first.publicInputs.receiptNullifier === again.publicInputs.receiptNullifier, first.publicInputs.receiptNullifier === third.publicInputs.receiptNullifier]).toEqual([true, false]);
  });

  it("refuses to build a receipt from someone else's payout note", () => {
    const { tree, position } = ended(130n * USDG);
    expect(() => tradeReceiptWitness({ deployment: DEPLOYMENT, position: { ...position, payout: { ...position.payout, value: 131n * USDG } }, tree, disclosure: ALL, statement: 1n }))
      .toThrow("payout is not this position's close note");
  });
});

function rebuild(pair: PairRecord, recNonce: bigint, payout: bigint): MerkleTree {
  const p = { ...pair, recNonce };
  const taker = deriveKeys(11n);
  const cm = pairCommitment(DEPLOYMENT, p);
  const nf = recNullifier(cm, recNonce);
  const payoutCm = noteCommitment(DEPLOYMENT, p.asset, payout, noteInner(ownerTag({ auth: taker.auth, pk: taker.pk }), outputRho(nf, 0n, 0), 77n));
  const tree = new MerkleTree();
  for (let i = 0; i < 12; i++) tree.insert(i === 3 ? cm : i === 9 ? payoutCm : BigInt(1000 + i));
  return tree;
}
