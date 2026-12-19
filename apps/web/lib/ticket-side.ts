"use client";

import { useSyncExternalStore } from "react";

export type TicketSide = "long" | "short";

/**
 * The perps ticket's side, shared so the phone's sticky Long and Short buttons can open the ticket already set. One
 * trade page is open at a time, so one value is enough.
 */
let side: TicketSide = "long";
const listeners = new Set<() => void>();

export function setTicketSide(next: TicketSide): void {
  if (side === next) return;
  side = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useTicketSide = (): TicketSide => useSyncExternalStore(subscribe, () => side, () => "long");
