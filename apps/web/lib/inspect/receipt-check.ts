import { parseAbi, type Hex } from "viem";
import { PRIVATE_DEPLOYMENT_PIN, PRIVATE_NOT_DEPLOYED } from "@/lib/private/config";
import { formatFixed } from "@rooq/sdk";
import type { TradeReceiptFailure } from "@rooq/private-sdk";
import { checkNoteReceipt, parseNoteReceipt, type NoteReceipt, type QueueEntry, type ReceiptFailure } from "@/lib/private/receipt";
import { amountText, client, readToken } from "./inspect";

const POOL_QUEUE = parseAbi([
  "function queueLength() view returns (uint256)",
  "function queueEntry(uint256 i) view returns ((uint8 kind, bytes32 a, bytes32 b, bytes32 c))",
  "function rootSeqOf(bytes32 root) view returns (uint256)",
]);

export type CheckedReceipt =
  | { readonly ok: true; readonly leafIndex: number; readonly amount: string; readonly origin: "deposit" | "note" }
  | { readonly ok: false; readonly leafIndex: number | null; readonly reason: ReceiptFailure | "NOT_CONFIGURED" };

/** Takes a file saved from Private activity, or a single receipt, and returns the receipts it holds. */
export function receiptsIn(text: string): NoteReceipt[] | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const list = typeof body === "object" && body !== null && Array.isArray((body as { receipts?: unknown }).receipts) ? (body as { receipts: unknown[] }).receipts : [body];
  const parsed = list.map(parseNoteReceipt);
  return parsed.length > 0 && parsed.every((r) => r !== null) ? (parsed as NoteReceipt[]) : null;
}

/** Checks each receipt in this browser against ShieldedPool storage over the public RPC. Nothing is sent to Rooq. */
export async function checkReceipts(receipts: readonly NoteReceipt[]): Promise<CheckedReceipt[]> {
  const pin = PRIVATE_DEPLOYMENT_PIN;
  if (!pin || PRIVATE_NOT_DEPLOYED) return receipts.map((r) => ({ ok: false, leafIndex: r.leafIndex, reason: "NOT_CONFIGURED" }));
  const sdk = await import("@rooq/private-sdk");
  await sdk.initCrypto();
  const rpc = client();
  const length = await rpc.readContract({ address: pin.pool, abi: POOL_QUEUE, functionName: "queueLength" });
  const readEntry = async (leafIndex: number): Promise<QueueEntry | null> => {
    if (BigInt(leafIndex) >= length) return null;
    const e = await rpc.readContract({ address: pin.pool, abi: POOL_QUEUE, functionName: "queueEntry", args: [BigInt(leafIndex)] });
    return { kind: e.kind, a: e.a as Hex, b: e.b as Hex, c: e.c as Hex };
  };
  return Promise.all(
    receipts.map(async (r): Promise<CheckedReceipt> => {
      const result = await checkNoteReceipt(r, { pin, commitmentOf: sdk.noteCommitment, readEntry });
      if (!result.ok) return { ok: false, leafIndex: r.leafIndex, reason: result.reason };
      return { ok: true, leafIndex: result.leafIndex, amount: amountText(result.value, await readToken(rpc, result.asset)), origin: result.origin };
    }),
  );
}

/** A checked trade receipt: what it proves, formatted, or why it was refused. Fields the trader hid are null. */
export type CheckedTradeReceipt =
  | {
      readonly ok: true;
      readonly returnPct: string | null;
      readonly pnl: string | null;
      readonly market: string | null;
      readonly side: "Long" | "Short" | null;
      readonly size: string | null;
      readonly entry: string | null;
      readonly margin: string | null;
      readonly boundTo: "nothing" | "a presenter";
    }
  | { readonly ok: false; readonly reason: TradeReceiptFailure | "NOT_CONFIGURED" };

export function isTradeReceipt(body: unknown): boolean {
  return typeof body === "object" && body !== null && (body as { type?: unknown }).type === "rooq-trade-receipt";
}

const signedPct = (bps: bigint): string => `${bps < 0n ? "-" : "+"}${(Number(bps < 0n ? -bps : bps) / 100).toFixed(2)}%`;

/**
 * Checks a zero-knowledge trade receipt in this browser: the proof against this site's own copy of the circuit, and its
 * tree root against ShieldedPool over the public RPC. Nothing is sent to Rooq.
 */
export async function checkTradeReceiptBody(body: unknown): Promise<CheckedTradeReceipt> {
  const pin = PRIVATE_DEPLOYMENT_PIN;
  if (!pin || PRIVATE_NOT_DEPLOYED) return { ok: false, reason: "NOT_CONFIGURED" };
  const sdk = await import("@rooq/private-sdk");
  const { installCrsMirror, verify } = await import("@/lib/private/prover");
  await sdk.initCrypto();
  installCrsMirror();
  const rpc = client();
  const checked = await sdk.checkTradeReceipt(body, {
    chainId: pin.chainId,
    deploymentId: pin.deploymentId,
    rootKnown: async (root) => (await rpc.readContract({ address: pin.pool, abi: POOL_QUEUE, functionName: "rootSeqOf", args: [sdk.toHex32(root)] })) !== 0n,
    verifyProof: (proof, publicInputs) => verify("trade_receipt", { proof, publicInputs: [...publicInputs] }),
  });
  if (!checked.ok) return { ok: false, reason: checked.reason };
  const r = checked.result;
  const token = await readToken(rpc, pin.asset);
  const amount = (x: bigint): string => `${x < 0n ? "-" : "+"}${amountText(x < 0n ? -x : x, token)}`;
  const { keyForMarket } = await import("@/lib/private/markets");
  return {
    ok: true,
    returnPct: r.returnBps === null ? null : signedPct(r.returnBps),
    pnl: r.pnl === null ? null : amount(r.pnl),
    market: r.market === null ? null : (keyForMarket(r.market) ?? `Market ${r.market}`),
    side: r.isShort === null ? null : r.isShort ? "Short" : "Long",
    size: r.size === null ? null : formatFixed(r.size, 18, 4),
    entry: r.entry === null ? null : formatFixed(r.entry, 18, 2),
    margin: r.margin === null ? null : amountText(r.margin, token),
    boundTo: r.statement === 0n ? "nothing" : "a presenter",
  };
}
