import { BASE_LIVE, X_HANDLE, X_URL } from "@rooq/config";
import { APP_URL, BLOG_URL, DOCS_URL, SUPPORT_EMAIL } from "@/lib/site";
import { CookieSettingsButton } from "./cookie-settings";
import styles from "./footer.module.css";
import { Wordmark } from "./wordmark";

/** The brand footer from rooq.trade, shared by the docs and the blog. Links are absolute so it works on either host. */
export function Footer() {
  const docs = (path: string) => `${DOCS_URL}${path}`;
  return (
    <footer className={styles.footer}>
      <div className={styles.disclosure}>
        <p>{BASE_LIVE ? "Robinhood Chain, Elysium, BNB Chain and Base testnets." : "Robinhood Chain, Elysium and BNB Chain testnets."} Leverage can lose your entire margin, and prices can move fast. Deposits and withdrawals are visible on the public chain.</p>
        <p className={styles.runsOn}>Rooq is an independent protocol, not affiliated with the chains it runs on.</p>
      </div>
      <div className={styles.grid}>
        <div className={styles.brand}>
          <a aria-label="Rooq home" className={styles.wordmark} href={APP_URL}>
            <Wordmark variant="letters" />
          </a>
          <p>Private trading on chain. Your balances and positions stay out of public view.</p>
          <a className={styles.pill} href={X_URL} rel="noreferrer me" target="_blank">
            <svg aria-hidden="true" focusable="false" height="16" viewBox="0 0 24 24" width="16">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" fill="currentColor" />
            </svg>
            <span>{`Follow ${X_HANDLE}`}</span>
          </a>
          <a className={styles.pill} href={`mailto:${SUPPORT_EMAIL}`}>
            <svg aria-hidden="true" focusable="false" height="16" viewBox="0 0 24 24" width="16">
              <path d="M3 6h18v12H3zM3 7l9 6 9-6" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
            </svg>
            <span>{SUPPORT_EMAIL}</span>
          </a>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <a href={APP_URL}>Open Rooq</a>
          <a href={`${APP_URL}/app/markets`}>Markets</a>
          <a href={`${APP_URL}/inspect`}>Inspect a transaction</a>
          <a href={`${APP_URL}/status`}>System status</a>
        </nav>
        <nav aria-label="Learn">
          <h2>Learn</h2>
          <a href={DOCS_URL}>Docs</a>
          <a href={BLOG_URL}>Blog</a>
          <a href={docs("/how-privacy-works")}>How privacy works</a>
          <a href={docs("/risks")}>Risks</a>
        </nav>
        <nav aria-label="More">
          <h2>More</h2>
          <a href={docs("/api-and-sdk")}>API and SDK</a>
          <a href={docs("/terms")}>Terms</a>
          <a href={docs("/privacy-policy")}>Privacy</a>
          <a href={docs("/llms.txt")}>llms.txt</a>
          <CookieSettingsButton className={styles.linkButton} />
        </nav>
      </div>
      <div aria-hidden="true" className={styles.ghost}>
        <Wordmark variant="letters" />
      </div>
    </footer>
  );
}
