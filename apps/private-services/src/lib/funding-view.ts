import { toHex32 } from "@rooq/private-sdk";
import type { FundingEvent } from "./ledger";

/**
 * One funding epoch as the read API serves it. `compact` drops the per-epoch ciphertext, head and consumed count, which
 * the web app never reads and which make up most of each epoch's ~1.9 KB, so a wallet's first load fetches about a tenth
 * of the bytes. The full form stays the default for anything that still reads those fields.
 */
export function fundingView(e: FundingEvent, compact: boolean): Record<string, unknown> {
  const base = { index: e.index, asOf: e.asOf, dt: e.dt, mark: e.mark, block: e.block };
  return compact ? base : { ...base, head: toHex32(e.head), consumed: e.consumed, ciphertext: e.ciphertext.map(toHex32) };
}

/** `fields=compact` on the query string, and nothing else, asks for the compact form. */
export function wantsCompact(url: URL): boolean {
  return url.searchParams.get("fields") === "compact";
}

/** At most this many epochs per request to /v1/funding; a compact epoch is about 170 bytes. */
export const ALL_FUNDING_LIMIT = 4096;

/**
 * Every market's funding epochs in one list, in chain order, from position `from`. A wallet keeps its position (the
 * number of epochs it holds across all markets), so a later read returns only new ones, whatever market they belong to.
 * Every visitor asks for the same thing, so the request says nothing about which market it cares about.
 */
export function allFundingPage(events: readonly FundingEvent[], from: number, limit: number): { total: number; items: Record<string, unknown>[]; nextFrom: number | null } {
  const start = Math.max(0, Math.min(from, events.length));
  const slice = events.slice(start, start + limit);
  const next = start + slice.length;
  return { total: events.length, items: slice.map((e) => ({ market: e.market, ...fundingView(e, true) })), nextFrom: next < events.length ? next : null };
}
