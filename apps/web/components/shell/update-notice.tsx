"use client";

import { useEffect, useState } from "react";
import { usePrivate } from "@/lib/private/client";

const CHECK_EVERY_MS = 5 * 60_000;
const BUSY = new Set(["preparing_proof", "queued", "submitted", "included", "rechecking", "awaiting_signature"]);

/** The build this tab loaded. Development has none, so the check stays off there. */
const LOADED_BUILD = process.env.NEXT_PUBLIC_DEPLOY_ID ?? null;

/**
 * Asks the server which build it serves, every few minutes and whenever the tab comes back into view, and offers a
 * refresh when it's newer than the one this tab runs. It never reloads by itself: a reload in the middle of a proof would
 * drop it, so the button waits while an operation is being proved or sent.
 */
export function UpdateNotice() {
  const [newer, setNewer] = useState(false);
  const { ops } = usePrivate();
  const busy = ops.some((o) => BUSY.has(o.stage));

  useEffect(() => {
    if (!LOADED_BUILD) return;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/version", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
        const { build } = (await res.json()) as { build: string | null };
        if (!stopped && build && build !== LOADED_BUILD) setNewer(true);
      } catch (error) {
        console.warn("rooq: version check skipped", error);
      }
    };
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    void check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!newer) return null;
  return (
    <div className="update-notice" role="status" data-testid="update-notice">
      <span>A newer version of Rooq is out.</span>
      <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => window.location.reload()}>
        {busy ? "Refresh after your operation" : "Refresh"}
      </button>
    </div>
  );
}
