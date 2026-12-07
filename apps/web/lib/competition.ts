import type { TradeReceipt } from "@rooq/private-sdk";

/**
 * The running trading competition's API, e.g. https://api.rooq.trade/v1/competition/round-1. Every network's build points
 * at the same one, so one leaderboard covers every chain. Unset means no competition on this build.
 */
/** The round's X post, for sites whose competition service predates postUrl in its config. */
const POST_URL_FALLBACK: string | null = process.env.NEXT_PUBLIC_COMPETITION_POST_URL?.trim() || null;

export const COMPETITION_API: string | null = process.env.NEXT_PUBLIC_COMPETITION_API_URL?.replace(/\/+$/, "") || null;

export interface CompetitionInfo {
  readonly id: string;
  readonly title: string;
  readonly startsAt: number;
  readonly endsAt: number;
  /** The X post entrants quote with their result; null until the round's post is out. */
  readonly postUrl: string | null;
  readonly chains: readonly { readonly chainId: number; readonly name: string; readonly minLeaf: number; readonly minMargin: string }[];
}

export interface Standing {
  readonly rank: number;
  readonly handle: string;
  readonly scoreBps: number;
  readonly avgReturnBps: number;
  readonly bestReturnBps: number;
  readonly trades: number;
  readonly wins: number;
  readonly eligible: boolean;
  readonly chainId: number;
}

export class EntryRefused extends Error {}

async function get<T>(path: string): Promise<T> {
  if (!COMPETITION_API) throw new Error("No competition is running.");
  const res = await fetch(`${COMPETITION_API}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Competition service answered ${res.status}.`);
  return (await res.json()) as T;
}

export const competitionInfo = async (): Promise<CompetitionInfo> => {
  const info = await get<CompetitionInfo>("");
  return { ...info, postUrl: info.postUrl ?? POST_URL_FALLBACK };
};
export const leaderboard = async (): Promise<readonly Standing[]> => (await get<{ standings: Standing[] }>("/leaderboard")).standings;

/** Sends a receipt made for this competition and handle. A refusal carries the server's reason in plain words. */
export async function enter(handle: string, receipt: TradeReceipt): Promise<{ readonly returnBps: number }> {
  if (!COMPETITION_API) throw new Error("No competition is running.");
  const res = await fetch(`${COMPETITION_API}/entries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handle, receipt }) });
  const body = (await res.json().catch(() => ({}))) as { message?: string; returnBps?: number };
  if (!res.ok) throw new EntryRefused(body.message ?? `The competition service answered ${res.status}.`);
  return { returnBps: body.returnBps ?? 0 };
}

export const pct = (bps: number): string => `${bps < 0 ? "-" : "+"}${(Math.abs(bps) / 100).toFixed(2)}%`;
