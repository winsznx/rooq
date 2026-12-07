"use client";

import { useState, useSyncExternalStore } from "react";
import { Dialog } from "./dialog";

const HIDE_KEY = "rooq-domain-move-hidden-v1";
const OLD_DOMAIN = "rooq.space";
const MAIN_DOMAIN = "rooq.trade";

/** True on a rooq.space host whose visitor hasn't asked to stop seeing the notice. Server renders never show it. */
function shouldShow(): boolean {
  if (!window.location.hostname.endsWith(OLD_DOMAIN)) return false;
  try {
    return window.localStorage.getItem(HIDE_KEY) !== "1";
  } catch {
    return true;
  }
}

const noSubscription = () => () => {};

/** The same page on the matching rooq.trade host: rooq.space -> rooq.trade, bnb.rooq.space -> bnb.rooq.trade. */
function mainDomainUrl(): string {
  const { hostname, pathname, search, hash } = window.location;
  return `https://${hostname.slice(0, -OLD_DOMAIN.length)}${MAIN_DOMAIN}${pathname}${search}${hash}`;
}

/**
 * rooq.space served the sites while rooq.trade was flagged. It keeps serving without a redirect, so shared links still work,
 * and tells visitors on every load that rooq.trade is the main domain again until they ask not to be told.
 */
export function DomainMoveNotice() {
  const eligible = useSyncExternalStore(noSubscription, shouldShow, () => false);
  const [closed, setClosed] = useState(false);
  const [hideForGood, setHideForGood] = useState(false);

  const close = () => {
    if (hideForGood) {
      try {
        window.localStorage.setItem(HIDE_KEY, "1");
      } catch {
        // Storage can be blocked; the notice then shows again on the next load, which is the safe default.
      }
    }
    setClosed(true);
  };

  return (
    <Dialog
      open={eligible && !closed}
      onOpenChange={(open) => (open ? undefined : close())}
      title="Rooq is back on rooq.trade"
      width={460}
      description="rooq.trade is our main domain again, cleared by MetaMask and Google. Your private account comes with you: connect the same wallet and sign in, and it opens the same account."
      footer={
        <>
          <button className="btn" type="button" onClick={close}>
            Stay here
          </button>
          <a className="btn btn-primary" data-keep-domain href={eligible ? mainDomainUrl() : `https://${MAIN_DOMAIN}`}>
            Go to rooq.trade
          </a>
        </>
      }
    >
      <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
        <input type="checkbox" checked={hideForGood} onChange={(e) => setHideForGood(e.target.checked)} />
        Don&apos;t show this again
      </label>
    </Dialog>
  );
}
