"use client";

import { useSyncExternalStore } from "react";
import { DOCS_URL } from "@/lib/site";
import { consentPending, saveConsent, subscribeConsent } from "@rooq/ui/consent";
import styles from "./consent-banner.module.css";

/**
 * Asks once which storage the visitor allows. Essential storage (the encrypted account, settings, wallet connection) always
 * runs; "Accept all" adds the anonymous visit counter. Reopened from "Cookie settings" in the footer.
 */
export function ConsentBanner() {
  const pending = useSyncExternalStore(subscribeConsent, consentPending, () => false);
  if (!pending) return null;
  return (
    <aside aria-label="Cookies and storage" className={styles.banner}>
      <p className={styles.title}>Cookies and storage</p>
      <p className={styles.body}>
        Rooq keeps your encrypted account, settings and wallet connection in this browser so the app works. With your OK, we also count visits as anonymous hourly totals. We set no ad or tracking cookies. <a href={`${DOCS_URL}/privacy-policy#cookies-and-storage`}>Privacy policy</a>
      </p>
      <div className={styles.actions}>
        <button className={styles.button} onClick={() => saveConsent(false)} type="button">
          Essential only
        </button>
        <button className={`${styles.button} ${styles.primary}`} onClick={() => saveConsent(true)} type="button">
          Accept all
        </button>
      </div>
    </aside>
  );
}
