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
