import { FREE_DOMAIN, T_RECEIPT } from "./constants";
import { hash } from "./crypto";
import { assertField, fromBytes, toHex32, type Hex } from "./field";
import { noteCommitment, noteInner, outputRho } from "./note";
import { pairCommitment, pairInput, recNullifier, type PairRecord } from "./pairs";
import type { MerkleTree } from "./tree";
import type { InputMap } from "./witness";
import { ownerTag } from "./keys";

/**
 * Zero-knowledge trade receipts (zk/circuits/trade_receipt, internal/engineering/zk-receipts/design.md). The taker of a
 * position that has ended proves its result and shows only the fields it picks. Checked off chain: no contract reads it.
 */
export const TRADE_RECEIPT_TYPE = "rooq-trade-receipt";
export const TRADE_RECEIPT_VERSION = 1;
export const TRADE_RECEIPT_CIRCUIT = "trade_receipt";

const BPS = 10_000n;

/** What a receipt shows. Anything left out is a zero in the proof, never a guess. */
export interface Disclosure {
  readonly market: boolean;
  readonly side: boolean;
  readonly size: boolean;
  readonly entry: boolean;
  readonly margin: boolean;
  readonly pnl: boolean;
  readonly returnOnMargin: boolean;
}

/** The circuit's disclose bits, in its order (SHOW_MARKET = bit 0 ... SHOW_RETURN = bit 6). */
const DISCLOSE_ORDER: readonly (keyof Disclosure)[] = ["market", "side", "size", "entry", "margin", "pnl", "returnOnMargin"];

export function discloseMask(d: Disclosure): bigint {
  return DISCLOSE_ORDER.reduce((mask, k, i) => (d[k] ? mask | (1n << BigInt(i)) : mask), 0n);
}

export function disclosureOf(mask: bigint): Disclosure {
  const on = (i: number): boolean => ((mask >> BigInt(i)) & 1n) === 1n;
  return { market: on(0), side: on(1), size: on(2), entry: on(3), margin: on(4), pnl: on(5), returnOnMargin: on(6) };
}

/** Public inputs of trade_receipt, decoded. Fields not disclosed are null. */
export interface TradeReceiptPublic {
  readonly root: bigint;
  readonly deployment: bigint;
  readonly minLeaf: bigint;
  readonly statement: bigint;
  readonly receiptNullifier: bigint;
  readonly disclosure: Disclosure;
  readonly market: bigint | null;
  readonly isShort: boolean | null;
  readonly size: bigint | null;
  readonly entry: bigint | null;
  readonly margin: bigint | null;
  /** Signed, in collateral units. */
  readonly pnl: bigint | null;
  /** Signed, in basis points of the final margin, floored toward zero. */
  readonly returnBps: bigint | null;
}

/** The order main() declares its public inputs in. */
const PUBLIC_COUNT = 15;

export function decodeTradeReceiptPublic(inputs: readonly (Hex | string)[]): TradeReceiptPublic {
  if (inputs.length !== PUBLIC_COUNT) throw new RangeError(`trade_receipt has ${PUBLIC_COUNT} public inputs, got ${inputs.length}`);
  const v = inputs.map((x) => BigInt(x));
  const [root, deployment, minLeaf, statement, receiptNullifier, mask, market, isShort, size, entry, margin, pnlNeg, pnlAbs, retNeg, retBps] = v as [
    bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint,
  ];
  const d = disclosureOf(mask);
  const signed = (neg: bigint, abs: bigint): bigint => (neg === 1n ? -abs : abs);
  return {
    root, deployment, minLeaf, statement, receiptNullifier, disclosure: d,
    market: d.market ? market : null,
    isShort: d.side ? isShort === 1n : null,
    size: d.size ? size : null,
    entry: d.entry ? entry : null,
    margin: d.margin ? margin : null,
    pnl: d.pnl ? signed(pnlNeg, pnlAbs) : null,
    returnBps: d.returnOnMargin ? signed(retNeg, retBps) : null,
  };
}

/**
 * The statement a competition binds a receipt to: its id and the entrant's handle, case and a leading "@" ignored. A proof
 * made for one statement fails verification for any other, so a copied receipt can't be entered under another name.
 */
export function competitionStatement(competitionId: string, handle: string): bigint {
  const text = `${competitionId}\u0000${handle.trim().replace(/^@/, "").toLowerCase()}`;
  const bytes = new TextEncoder().encode(text);
  const chunks: bigint[] = [];
  for (let i = 0; i < bytes.length; i += 31) chunks.push(fromBytes(bytes.slice(i, i + 31)));
  return hash([T_RECEIPT, BigInt(bytes.length), ...chunks]);
}

/** A position that has ended, as the taker's wallet holds it. */
export interface EndedPosition {
  /** The final version, the one the close or liquidation consumed. */
  readonly pair: PairRecord;
  readonly pairLeafIndex: number;
  /** The position's one-time key: auth_key(sk) is the record's taker_auth. */
  readonly sk: bigint;
  /** The taker's payout note from that close (rho output_rho(nf, 0, 0)). */
  readonly payout: { readonly value: bigint; readonly blind: bigint; readonly leafIndex: number };
}

export interface TradeReceiptRequest {
  readonly deployment: bigint;
  readonly position: EndedPosition;
  readonly tree: MerkleTree;
  readonly disclosure: Disclosure;
  readonly statement: bigint;
  /** Leaf index both the position and its payout must be at or after; 0 for no window. */
  readonly minLeaf?: number;
}

/** Witness for trade_receipt, with every check the circuit makes repeated here so a bad request fails before proving. */
export function tradeReceiptWitness(r: TradeReceiptRequest): { inputs: InputMap; publicInputs: TradeReceiptPublic } {
  const p = r.position.pair;
  const { payout } = r.position;
  const minLeaf = BigInt(r.minLeaf ?? 0);
  if (p.takerMargin === 0n) throw new RangeError("position has no taker margin");
  if (BigInt(r.position.pairLeafIndex) < minLeaf || BigInt(payout.leafIndex) < minLeaf) throw new RangeError("position is older than the window");
  assertField(r.statement, "statement");
  const cm = pairCommitment(r.deployment, p);
  const nf = recNullifier(cm, p.recNonce);
  const owner = ownerTag({ auth: p.takerAuth, pk: { x: p.takerX, y: p.takerY } });
  const payoutCm = noteCommitment(r.deployment, p.asset, payout.value, noteInner(owner, outputRho(nf, 0n, 0), payout.blind), FREE_DOMAIN);
  if (r.tree.leaf(r.position.pairLeafIndex) !== cm) throw new RangeError("position is not the leaf at its index");
  if (r.tree.leaf(payout.leafIndex) !== payoutCm) throw new RangeError("payout is not this position's close note");
  const root = r.tree.root();
  const loss = payout.value < p.takerMargin;
  const abs = loss ? p.takerMargin - payout.value : payout.value - p.takerMargin;
  const ret = (abs * BPS) / p.takerMargin;
  const d = r.disclosure;
  const mask = discloseMask(d);
  const show = (on: boolean, x: bigint): bigint => (on ? x : 0n);
  const neg = loss ? 1n : 0n;
  const receiptNullifier = hash([T_RECEIPT, r.position.sk, cm]);
  const pub = [
    root, r.deployment, minLeaf, r.statement, receiptNullifier, mask,
    show(d.market, p.market), show(d.side, p.isShort), show(d.size, p.size), show(d.entry, p.entry), show(d.margin, p.takerMargin),
    show(d.pnl, neg), show(d.pnl, abs), show(d.returnOnMargin, neg), show(d.returnOnMargin, ret),
  ];
  const names = ["root", "deployment", "min_leaf", "statement", "receipt_nf", "disclose", "market", "is_short", "size", "entry", "margin", "pnl_negative", "pnl_abs", "return_negative", "return_bps"];
  const inputs: InputMap = {
    pair: pairInput(p), pair_index: toHex32(BigInt(r.position.pairLeafIndex)), pair_path: r.tree.path(r.position.pairLeafIndex).map(toHex32),
    sk: toHex32(r.position.sk), payout: toHex32(payout.value), payout_blind: toHex32(payout.blind),
    payout_index: toHex32(BigInt(payout.leafIndex)), payout_path: r.tree.path(payout.leafIndex).map(toHex32),
    ...Object.fromEntries(names.map((n, i) => [n, toHex32(pub[i]!)])),
  };
  return { inputs, publicInputs: decodeTradeReceiptPublic(pub.map(toHex32)) };
}

/** The file a trader shares. Everything in it is public by design. */
export interface TradeReceipt {
  readonly type: typeof TRADE_RECEIPT_TYPE;
  readonly version: typeof TRADE_RECEIPT_VERSION;
  readonly chainId: number;
  readonly deploymentId: string;
  readonly circuit: typeof TRADE_RECEIPT_CIRCUIT;
  readonly proof: Hex;
  readonly publicInputs: readonly Hex[];
}

const HEX = /^0x[0-9a-fA-F]*$/;

/** Plain hex conversion: this module runs in browsers and workers, where Buffer doesn't exist. */
function bytesToHex(b: Uint8Array): Hex {
  return `0x${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

function hexToBytes(h: string): Uint8Array {
  const s = h.slice(2);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export function tradeReceipt(chainId: number, deploymentId: bigint, proof: Uint8Array, publicInputs: readonly string[]): TradeReceipt {
  return {
    type: TRADE_RECEIPT_TYPE, version: TRADE_RECEIPT_VERSION, chainId, deploymentId: deploymentId.toString(), circuit: TRADE_RECEIPT_CIRCUIT,
    proof: bytesToHex(proof), publicInputs: publicInputs.map((x) => toHex32(BigInt(x))),
  };
}

/** Accepts only the exact shape tradeReceipt() writes, so a hand-edited file fails loudly. */
export function parseTradeReceipt(input: unknown): TradeReceipt | null {
  if (typeof input !== "object" || input === null) return null;
  const r = input as Record<string, unknown>;
  if (r.type !== TRADE_RECEIPT_TYPE || r.version !== TRADE_RECEIPT_VERSION || r.circuit !== TRADE_RECEIPT_CIRCUIT) return null;
  if (typeof r.chainId !== "number" || !Number.isSafeInteger(r.chainId)) return null;
  if (typeof r.deploymentId !== "string" || !/^\d{1,78}$/.test(r.deploymentId)) return null;
  if (typeof r.proof !== "string" || !HEX.test(r.proof) || r.proof.length < 4 || r.proof.length % 2 !== 0) return null;
  if (!Array.isArray(r.publicInputs) || r.publicInputs.length !== PUBLIC_COUNT || !r.publicInputs.every((x) => typeof x === "string" && HEX32.test(x))) return null;
  return {
    type: TRADE_RECEIPT_TYPE, version: TRADE_RECEIPT_VERSION, chainId: r.chainId, deploymentId: r.deploymentId, circuit: TRADE_RECEIPT_CIRCUIT,
    proof: r.proof as Hex, publicInputs: r.publicInputs as Hex[],
  };
}

export type TradeReceiptFailure = "MALFORMED" | "OTHER_DEPLOYMENT" | "UNKNOWN_ROOT" | "BAD_PROOF" | "WRONG_STATEMENT" | "OUTSIDE_WINDOW";

export type TradeReceiptCheck =
  | { readonly ok: true; readonly result: TradeReceiptPublic }
  | { readonly ok: false; readonly reason: TradeReceiptFailure };

export interface TradeReceiptCheckDeps {
  readonly chainId: number;
  readonly deploymentId: bigint;
  /** True when the pool has ever had this root (ShieldedPool.rootSeqOf(root) != 0). */
  readonly rootKnown: (root: bigint) => Promise<boolean>;
  /** Verifies an UltraHonk proof against the committed trade_receipt circuit, never one supplied with the receipt. */
  readonly verifyProof: (proof: Uint8Array, publicInputs: readonly string[]) => Promise<boolean>;
  /** When set, the receipt must have been made for exactly this statement. */
  readonly statement?: bigint;
  /** When set, the receipt's window must start exactly here. */
  readonly minLeaf?: bigint;
}

/** Checks a receipt end to end: shape, deployment, root on chain, proof, and the caller's statement and window. */
export async function checkTradeReceipt(input: unknown, deps: TradeReceiptCheckDeps): Promise<TradeReceiptCheck> {
  const receipt = parseTradeReceipt(input);
  if (!receipt) return { ok: false, reason: "MALFORMED" };
  const result = decodeTradeReceiptPublic(receipt.publicInputs);
  if (receipt.chainId !== deps.chainId || BigInt(receipt.deploymentId) !== deps.deploymentId || result.deployment !== deps.deploymentId) return { ok: false, reason: "OTHER_DEPLOYMENT" };
  if (deps.statement !== undefined && result.statement !== deps.statement) return { ok: false, reason: "WRONG_STATEMENT" };
  if (deps.minLeaf !== undefined && result.minLeaf !== deps.minLeaf) return { ok: false, reason: "OUTSIDE_WINDOW" };
  if (!(await deps.rootKnown(result.root))) return { ok: false, reason: "UNKNOWN_ROOT" };
  const proof = hexToBytes(receipt.proof);
  if (!(await deps.verifyProof(proof, receipt.publicInputs))) return { ok: false, reason: "BAD_PROOF" };
  return { ok: true, result };
}
