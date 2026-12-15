"use client";

import { useState } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { WALLET_APPS, closeWalletApps, needsWalletApp, openWalletApps, useWalletAppsOpen } from "@/lib/wallet-apps";
import { Dialog } from "./feedback/dialog";

/** Connect: RainbowKit's wallet list where the browser has a wallet, the open-in-your-wallet sheet on a phone without one. */
export function useConnectWallet(): () => void {
  const { openConnectModal } = useConnectModal();
  return () => (needsWalletApp() ? openWalletApps() : openConnectModal?.());
}

export function OpenInWalletDialog() {
  const open = useWalletAppsOpen();
  const [copied, setCopied] = useState(false);
  const pageUrl = typeof window === "undefined" ? "" : window.location.href;

  const copyLink = () => {
    navigator.clipboard
      .writeText(pageUrl)
      .then(() => setCopied(true))
      .catch((error: unknown) => console.warn("rooq: couldn't copy the page link", error));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          closeWalletApps();
          setCopied(false);
        }
      }}
      title="Open Rooq in your wallet"
      description="This browser has no wallet. Open this page in your wallet app's browser and connect there."
      width={440}
    >
      <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
        {WALLET_APPS.map((app) => (
          <a key={app.id} className="btn btn-lg btn-block" href={app.link(pageUrl)} rel="noreferrer">
            Open in {app.name}
          </a>
        ))}
        <button type="button" className="btn btn-ghost btn-block" onClick={copyLink}>
          {copied ? "Link copied" : "Copy link"}
        </button>
        <p className="notice" role="note">
          Using another wallet? Copy the link and paste it into your wallet app&apos;s browser. Inside X or Telegram, open this page in Safari or Chrome first.
        </p>
      </div>
    </Dialog>
  );
}
