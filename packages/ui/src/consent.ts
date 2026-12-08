/**
 * The visitor's storage choice, shared by every Rooq site so the app, docs and blog all honour one decision.
 *
 * Essential storage always runs: the encrypted account, settings and the wallet connection are what the app needs to work.
 * Analytics is the only optional category: the anonymous visit counter, which runs only after the visitor accepts it.
 * Rooq sets no cookies outside its admin sign-in, so this governs browser storage and the visit beacon, not cookies.
 */
export interface StorageConsent {
  readonly analytics: boolean;
  /** ISO time of the choice. */
  readonly decidedAt: string;
}

/** Bump the version to ask everyone again when what the optional category covers changes. */
export const CONSENT_KEY = "rooq-consent-v1";

const listeners = new Set<() => void>();
let reopened = false;
/** The choice made this page view, for browsers that block storage. */
let remembered: StorageConsent | null = null;

function notify(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeConsent(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CONSENT_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Null when the visitor hasn't chosen on this browser. */
export function readConsent(): StorageConsent | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return remembered;
    const parsed = JSON.parse(raw) as Partial<StorageConsent>;
    return typeof parsed.analytics === "boolean" && typeof parsed.decidedAt === "string" ? { analytics: parsed.analytics, decidedAt: parsed.decidedAt } : null;
  } catch {
    return remembered;
  }
}

export function analyticsAllowed(): boolean {
  return readConsent()?.analytics === true;
}

export function saveConsent(analytics: boolean): void {
  remembered = { analytics, decidedAt: new Date().toISOString() };
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(remembered));
  } catch {
    // Blocked storage: the choice holds for this page view only, and the banner asks again next time.
  }
  reopened = false;
  notify();
}

/** Shows the banner again, from a "Cookie settings" link. */
export function reopenConsent(): void {
  reopened = true;
  notify();
}

/** Whether the banner should show: no choice yet, or the visitor asked to change it. */
export function consentPending(): boolean {
  return reopened || readConsent() === null;
}
