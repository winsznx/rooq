"use client";

import { useSyncExternalStore } from "react";

/** A large screen with a mouse: links prefetch as usual there. */
const ROOMY = "(min-width: 1024px) and (pointer: fine)";

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia(ROOMY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function prefetchAllowed(): boolean {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  return window.matchMedia(ROOMY).matches && !saveData;
}

/**
 * Next.js prefetches every app link in view. On a phone that was 9 background requests per page, on the same slow link
 * the private account loads over, so phones and Data Saver fetch a page only when it's tapped. The server render and the
 * first client render say "no prefetch", so a phone never starts one; a desktop turns it on right after.
 */
export function useNavPrefetch(): false | null {
  return useSyncExternalStore(subscribe, prefetchAllowed, () => false) ? null : false;
}
