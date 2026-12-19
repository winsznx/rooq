"use client";

import { useSyncExternalStore } from "react";

/**
 * A phone browser (Safari, Chrome) has no wallet in the page, so connecting there can't work. These links open the same
 * page inside a wallet app's own browser, where its injected wallet connects as usual. No relay or third-party code runs
 * in this page, which derives keys from a wallet signature.
 *
 * Formats, checked against each wallet's docs or source in Dec 2026:
 * - MetaMask: link.metamask.io/dapp/<url without scheme>; the app keeps the path, query and hash.
 * - Trust Wallet: link.trustwallet.com/open_url?coin_id=60&url=<encoded url>.
 * - Bitget Wallet: bkcode.vip?action=dapp&url=<encoded url>; the only form Android accepts.
 * The `url=` forms must be encoded, or the wallet drops this page's own query string.
 */
export interface WalletApp {
  readonly id: "metamask" | "trust" | "bitget";
  readonly name: string;
  readonly link: (pageUrl: string) => string;
}

export const WALLET_APPS: readonly WalletApp[] = [
  { id: "metamask", name: "MetaMask", link: (url) => `https://link.metamask.io/dapp/${url.replace(/^https?:\/\//, "")}` },
  { id: "trust", name: "Trust Wallet", link: (url) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url)}` },
  { id: "bitget", name: "Bitget Wallet", link: (url) => `https://bkcode.vip?action=dapp&url=${encodeURIComponent(url)}` },
];

interface WalletWindow {
  readonly ethereum?: unknown;
}

/** iPadOS reports itself as a Mac, so a touch screen on "Macintosh" counts as a tablet. */
export function isMobileBrowser(userAgent: string, maxTouchPoints: number): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

/** Checked at tap time: some wallets' browsers inject their provider a moment after the page loads. */
export function needsWalletApp(): boolean {
  if (typeof window === "undefined") return false;
  return (window as WalletWindow).ethereum === undefined && isMobileBrowser(navigator.userAgent, navigator.maxTouchPoints);
}

let open = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setOpen = (next: boolean) => {
  open = next;
  for (const listener of listeners) listener();
};

export const openWalletApps = (): void => setOpen(true);
export const closeWalletApps = (): void => setOpen(false);
export const useWalletAppsOpen = (): boolean => useSyncExternalStore(subscribe, () => open, () => false);
