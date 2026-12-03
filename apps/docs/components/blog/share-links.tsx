"use client";

import { useState } from "react";
import styles from "./blog.module.css";

export function ShareLinks({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked (permissions, insecure context): hand the link over to copy by hand.
      window.prompt("Copy this link", url);
    }
  };
  return (
    <div className={styles.share}>
      <p className={styles.eyebrow}>Share this post</p>
      <div className={styles.shareRow}>
        <a aria-label="Share on X" className={styles.shareButton} href={`https://x.com/intent/post?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`} rel="noreferrer" target="_blank">
          <svg aria-hidden="true" height="14" viewBox="0 0 24 24" width="14">
            <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.31L5.47 21H2.4l7.17-8.2L2 3h6.33l4.36 5.77L17.75 3Zm-1.08 16.2h1.7L7.4 4.72H5.58L16.67 19.2Z" fill="currentColor" />
          </svg>
        </a>
        <a aria-label="Share on LinkedIn" className={styles.shareButton} href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`} rel="noreferrer" target="_blank">
          <svg aria-hidden="true" height="14" viewBox="0 0 24 24" width="14">
            <path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4V21H3V9.75Zm6.5 0h3.83v1.54h.05c.53-1.01 1.84-2.07 3.79-2.07 4.05 0 4.8 2.67 4.8 6.13V21h-4v-5.07c0-1.21-.02-2.77-1.69-2.77-1.69 0-1.95 1.32-1.95 2.68V21h-4V9.75Z" fill="currentColor" />
          </svg>
        </a>
        <button aria-label={copied ? "Link copied" : "Copy link"} className={styles.shareButton} onClick={() => void copy()} type="button">
          {copied ? (
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
              <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
            </svg>
          ) : (
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 24 24" width="14">
              <path d="M10 14a4.5 4.5 0 0 0 6.36 0l3-3a4.5 4.5 0 0 0-6.36-6.36l-1.25 1.25M14 10a4.5 4.5 0 0 0-6.36 0l-3 3a4.5 4.5 0 0 0 6.36 6.36l1.25-1.25" stroke="currentColor" strokeLinecap="round" strokeWidth="1.75" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}
