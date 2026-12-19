import { PRIVATE_READ_URL } from "@/lib/private/config";

/**
 * Rooq's own test USDG faucet on Robinhood Chain testnet (apps/private-services/src/lib/faucet.ts). It sends test USDG,
 * plus a little gas when the wallet has almost none, to the connected wallet's public address. Shielding comes after.
 */
export interface FaucetClaim {
  readonly tx: string;
  readonly gasTx: string | null;
  /** USDG base units (6 decimals). */
  readonly amount: string;
  readonly nextClaimAt: number;
}

export class FaucetRefused extends Error {}

interface ErrorBody {
  readonly message?: string;
  readonly details?: { readonly reason?: string; readonly retryAfter?: number };
}

/** "3 hours", "45 minutes": the coarsest unit that still reads as a real wait. */
export function waitText(seconds: number): string {
  if (seconds >= 2 * 3600) return `${Math.round(seconds / 3600)} hours`;
  if (seconds >= 3600) return "1 hour";
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
}

/** The refusal as one plain sentence, naming the wait for a cooldown. */
export function refusalText(status: number, body: ErrorBody): string {
  const d = body.details;
  if (d?.reason === "COOLDOWN" && typeof d.retryAfter === "number") return `This wallet or network already claimed today. You can claim again in ${waitText(d.retryAfter)}.`;
  return body.message ?? `The faucet answered ${status}. Try again in a minute.`;
}

export async function claimTestUsdg(address: string): Promise<FaucetClaim> {
  const res = await fetch(`${PRIVATE_READ_URL}/v1/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
  const body = (await res.json().catch(() => ({}))) as ErrorBody & Partial<FaucetClaim>;
  if (!res.ok) throw new FaucetRefused(refusalText(res.status, body));
  if (typeof body.tx !== "string" || typeof body.amount !== "string" || typeof body.nextClaimAt !== "number") throw new FaucetRefused("The faucet answered in a shape this page doesn't know.");
  return { tx: body.tx, gasTx: typeof body.gasTx === "string" ? body.gasTx : null, amount: body.amount, nextClaimAt: body.nextClaimAt };
}
