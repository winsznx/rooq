import type { ActivityEntry } from "./types";

export const ACTIVITY_FILTERS = ["all", "opened", "closed", "refunded", "backed", "funds"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export const ACTIVITY_FILTER_LABELS: Record<ActivityFilter, string> = { all: "All", opened: "Opened", closed: "Closed", refunded: "Refunded", backed: "Backed", funds: "Funds" };

/** Which tab an entry belongs to besides All. Entries that fit none of them, such as swaps and liquidity, show under All only. */
export function filterOf(entry: ActivityEntry): ActivityFilter | null {
  switch (entry.kind) {
    case "open": return entry.role === "maker" ? "backed" : "opened";
    case "close": case "liquidated": case "forced": return "closed";
    case "refund": return "refunded";
    case "shield": case "unshield": case "transfer_in": return "funds";
    default: return null;
  }
}

export function matchesFilter(entry: ActivityEntry, filter: ActivityFilter): boolean {
  return filter === "all" || filterOf(entry) === filter;
}
