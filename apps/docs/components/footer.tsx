import styles from "./docs.module.css";
import { Wordmark } from "./wordmark";
import { X_HANDLE, X_URL } from "@rooq/config";
import { APP_URL, DOCS_URL, SUPPORT_EMAIL } from "@/lib/site";

export function Footer() {
  const year = new Date().getUTCFullYear();
  return (
    <footer className={styles.footer}>
      <p className={styles.footerNotice}>Robinhood Chain testnet. Leverage can lose your entire margin, and prices can move fast. Trading privately still has limits.</p>
      <nav aria-label="Footer" className={styles.footerLinks}>
        <a href={APP_URL}>Open Rooq</a>
        <a href={`${DOCS_URL}/risks`}>Risks</a>
        <a href={`${DOCS_URL}/terms`}>Terms</a>
        <a href={`${DOCS_URL}/privacy-policy`}>Privacy</a>
        <a href={X_URL} target="_blank" rel="noreferrer me">{`X ${X_HANDLE}`}</a>
        <a href={`${DOCS_URL}/llms.txt`}>llms.txt</a>
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
      </nav>
      <div className={styles.footerEnd}>
        <Wordmark className={styles.footerMark} />
        <span>{`© ${year} Rooq. An independent project on Robinhood Chain, not affiliated with Robinhood.`}</span>
      </div>
    </footer>
  );
}
