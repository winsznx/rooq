import type { ReactNode } from "react";
import { blogHref } from "@/lib/blog";
import { APP_URL, DOCS_URL } from "@/lib/site";
import docs from "../docs.module.css";
import { ReadingRule } from "../reading-rule";
import { ThemeToggle } from "../theme-toggle";
import { Wordmark } from "../wordmark";
import styles from "./blog.module.css";

/** The docs header without the sidebar: the blog reads full width, like the rest of the public site. */
export function BlogChrome({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  return (
    <div className={docs.shell}>
      <a className={docs.skipLink} href="#main">
        Skip to content
      </a>
      <header className={docs.header}>
        <div className={`${docs.headerInner} ${styles.headerInner}`}>
          <div className={docs.brand}>
            <a aria-label="Rooq blog" href={blogHref()}>
              <Wordmark className={docs.logo} />
            </a>
            <span className={docs.docsLabel}>Blog</span>
          </div>
          <nav aria-label="Site" className={`${docs.headerLinks} ${styles.links}`}>
            <a href={DOCS_URL}>Docs</a>
            <a className={styles.rss} href={blogHref("/rss.xml")}>RSS</a>
            <span className={styles.headerTheme}>
              <ThemeToggle />
            </span>
            <a className={docs.cta} href={APP_URL}>
              Open Rooq
            </a>
          </nav>
        </div>
        <ReadingRule />
      </header>
      <main className={styles.main} id="main" tabIndex={-1}>
        {children}
        {footer}
      </main>
    </div>
  );
}
