"use client";

import { useEffect, useRef, useState } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useAccount, useSignMessage, useSwitchChain, useWalletClient } from "wagmi";
import { CHAIN_CONFIG } from "@/lib/env";
import { Dialog } from "@/components/feedback/dialog";
import { useConnectWallet } from "@/components/open-in-wallet";
import { setHideValues } from "@/lib/preferences";
import { useWalletAppsOpen } from "@/lib/wallet-apps";
import { accountMessage, PREVIOUS_DERIVATION } from "@/lib/private/account";
import { closeAccountSheet, ensureAccount, tabSession, usePrivate, wallet, WalletError } from "@/lib/private/client";
import { createPasskey, passkeysAvailable, PasskeyUnsupported, assertPasskey as readPasskey } from "@/lib/private/passkey";
import { styles } from "./kit";

const IDLE_LOCK_MS = 15 * 60_000;

const EXPLAIN = "Nothing to write down. Whoever controls this wallet controls this private account, so only sign on Rooq.";

/** Keeps the worker's account tied to the connected wallet: disconnect clears keys, a switch opens the other wallet's account. */
export function WalletLink() {
  const { address } = useAccount();
  const { status, remembered, source } = usePrivate();
  const linked = useRef<string | undefined>(undefined);
  const resumed = useRef(false);
  useEffect(() => {
    // A reload starts with no address while the wallet reconnects, so only a change after a real address ends the session.
    if (linked.current !== undefined && linked.current !== address) tabSession.clear();
    linked.current = address;
    void wallet.setWallet(address?.toLowerCase() ?? null);
  }, [address]);
  useEffect(() => {
    if (!address) return;
    if (status === "unlocked") {
      if (source !== "previous") tabSession.mark(address);
      return;
    }
    // Only this device's key opens without a gesture. A passkey needs a tap and a signature needs the wallet, so those still ask.
    if (status !== "unlock" || remembered?.method !== "device" || resumed.current || !tabSession.has(address)) return;
    resumed.current = true;
    wallet.unlockRemembered(address, null).catch((error: unknown) => {
      tabSession.clear();
      console.warn("rooq: this tab's account didn't reopen after the reload", error);
    });
  }, [status, remembered, source, address]);
  return null;
}

export function LockWatcher() {
  const { status, ops } = usePrivate();
  const busy = ops.some((o) => ["preparing_proof", "queued", "submitted", "included", "waiting", "rechecking"].includes(o.stage));
  useEffect(() => {
    if (status !== "unlocked" || busy) return;
    let timer = window.setTimeout(() => void wallet.lock(), IDLE_LOCK_MS);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void wallet.lock(), IDLE_LOCK_MS);
    };
    window.addEventListener("keydown", reset);
    window.addEventListener("pointerdown", reset);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", reset);
      window.removeEventListener("pointerdown", reset);
    };
  }, [status, busy]);
  return null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** Connect, sign, continue. Opens over whatever the person was doing, so their inputs stay where they left them. */
export function AccountSheet() {
  const { address } = useAccount();
  return <Sheet key={address ?? "none"} address={address} />;
}

function Sheet({ address }: { address: string | undefined }) {
  const { status, remembered, verified, sheetOpen } = usePrivate();
  const { connectModalOpen } = useConnectModal();
  const connectWallet = useConnectWallet();
  const walletAppsOpen = useWalletAppsOpen();
  const { signMessageAsync } = useSignMessage();
  const { chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { data: walletClient } = useWalletClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [nonDeterministic, setNonDeterministic] = useState(false);
  const [showPasskey, setShowPasskey] = useState(false);
  // Signs the deployment's previous sign-in message, so an account opened before it changed can move its balance.
  const [previous, setPrevious] = useState(false);

  // The step that was running when something failed, so a wallet's terse error still says where it happened.
  const step = useRef<string | null>(null);
  const showBusy = (label: string) => {
    step.current = label;
    setBusy(label);
  };

  const run = async (label: string, fn: () => Promise<unknown>) => {
    showBusy(label);
    setError(null);
    try {
      await fn();
      if (!verified) setHideValues(true);
    } catch (err) {
      const rejected = isRejection(err);
      if (!rejected) console.warn("rooq: account step failed", step.current, err);
      setError(rejected ? "You declined in your wallet. Nothing changed." : err instanceof WalletError ? err.message : `Your wallet couldn't complete this (${(step.current ?? label).toLowerCase()}): ${walletDetail(err)}. Nothing changed.`);
      if (err instanceof WalletError && err.reason === "NON_DETERMINISTIC") setNonDeterministic(true);
    } finally {
      setBusy(null);
    }
  };

  const sign = () =>
    run("Waiting for your wallet", async () => {
      if (chainId !== CHAIN_CONFIG.chainId) {
        showBusy(`Switching your wallet to ${CHAIN_CONFIG.name}`);
        await switchChainAsync({ chainId: CHAIN_CONFIG.chainId }).catch((err: unknown) => {
          if (isRejection(err)) throw err;
          throw new WalletError("SWITCH_FAILED", `Your wallet couldn't switch to ${CHAIN_CONFIG.name} (${walletDetail(err)}). Switch to chain ${CHAIN_CONFIG.chainId} in your wallet, then sign again.`);
        });
        showBusy("Waiting for your wallet");
      }
      // A remembered connection can outlive the wallet's permission for this site. Asking again is instant when it still holds.
      if (walletClient) {
        const granted = await walletClient.requestAddresses().catch((err: unknown) => {
          if (isRejection(err)) throw err;
          throw new WalletError("ACCOUNTS_FAILED", `Your wallet couldn't confirm which account to use (${walletDetail(err)}). Disconnect, connect again, then sign.`);
        });
        if (!granted.some((a) => a.toLowerCase() === address?.toLowerCase())) {
          throw new WalletError("ACCOUNT_NOT_AUTHORIZED", "Your wallet didn't share this account with Rooq. Pick it in your wallet and try again.");
        }
      }
      const message = previous && PREVIOUS_DERIVATION !== null ? accountMessage(address!, PREVIOUS_DERIVATION) : accountMessage(address!);
      const first = await signMessageAsync({ message });
      if (verified) {
        await wallet.openSigned(address!, first, previous);
        return;
      }
      showBusy("Signing again to check this wallet");
      const second = await signMessageAsync({ message });
      await wallet.openSignedTwice(address!, first, second, previous);
    });

  const passkeyAccount = (create: boolean) =>
    run("Waiting for your passkey", async () => {
      const r = create ? await createPasskey(`Rooq ${address?.slice(0, 8)}`, "seed") : await readPasskey(null, "seed");
      await wallet.openPasskey(address!, r.output);
    });

  const unlockRemembered = () =>
    run("Unlocking", async () => {
      const output = remembered?.method === "passkey" ? (await readPasskey(remembered.credentialId, "remember")).output : null;
      await wallet.unlockRemembered(address!, output);
    });

  const title = status === "no_wallet" ? "Connect a wallet" : status === "unlock" ? "Unlock your private account" : "Open your private account";
  const showFallback = status === "sign" && (nonDeterministic || showPasskey);

  return (
    <Dialog open={sheetOpen && !connectModalOpen && !walletAppsOpen} onOpenChange={(o) => { if (!o) closeAccountSheet(); }} title={title} description={EXPLAIN} width={460}>
      <div className={styles.stack} data-testid="account-sheet">
        {status === "no_wallet" ? (
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={connectWallet}>Connect wallet</button>
        ) : null}
        {status === "unlock" ? (
          <>
            <button type="button" className="btn btn-primary btn-lg btn-block" disabled={busy !== null} onClick={() => void unlockRemembered()}>
              {busy ?? (remembered?.method === "passkey" ? "Unlock with passkey" : "Unlock on this device")}
            </button>
            <button type="button" className="btn btn-block" disabled={busy !== null} onClick={() => void sign()}>Sign with wallet instead</button>
          </>
        ) : null}
        {status === "sign" && !showFallback ? (
          <>
            <button type="button" className="btn btn-primary btn-lg btn-block" disabled={busy !== null} onClick={() => void sign()}>{busy ?? "Sign to continue"}</button>
            {!verified ? <p className={styles.hint}>Your wallet asks twice, once to sign and once to check it signs the same way. It costs nothing.</p> : null}
          </>
        ) : null}
        {status === "sign" && nonDeterministic ? <p className="notice" data-tone="warning" role="alert">This wallet signed the same message two different ways, so it can&apos;t hold a stable private account. Use a passkey instead.</p> : null}
        {showFallback ? (
          passkeysAvailable() ? (
            <>
              <button type="button" className="btn btn-block" disabled={busy !== null} onClick={() => void passkeyAccount(true)}>Create a passkey account</button>
              <button type="button" className="btn btn-block" disabled={busy !== null} onClick={() => void passkeyAccount(false)}>Use an existing passkey</button>
            </>
          ) : (
            <p className="notice" role="alert">This browser has no passkeys. Use a browser that does, or a wallet that signs the same way each time.</p>
          )
        ) : null}
        {status === "sign" && !showFallback ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPasskey(true)}>Use a passkey instead</button> : null}
        {status === "sign" && !showFallback && PREVIOUS_DERIVATION !== null ? (
          previous ? (
            <>
              <p className="notice" role="status">This opens the account you used before December 4, so you can move its balance. Send it privately to your current account, then sign in again normally.</p>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPrevious(false)}>Back to the normal sign-in</button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPrevious(true)}>Opened your account before December 4?</button>
          )
        ) : null}
        {error ? <p className="field-error" role="alert">{error}</p> : null}
      </div>
    </Dialog>
  );
}

export function DeviceLoss() {
  return <p className={styles.note}>Lost this device? Connect the same wallet on any browser and sign again. Your account rebuilds from chain data. Whoever controls this wallet controls this private account.</p>;
}

let rememberDismissed = false;

/** Optional, after the account opens. Passkey where PRF works, otherwise a device key this browser can't export. */
export function RememberCard() {
  const { status, remembered, source } = usePrivate();
  const [hidden, setHidden] = useState(rememberDismissed);
  const [note, setNote] = useState<string | null>(null);
  const [supported, setSupported] = useState(() => passkeysAvailable());
  if (status !== "unlocked" || remembered || hidden || source === "previous") return null;
  const withPasskey = async () => {
    try {
      const r = await createPasskey("Rooq device unlock", "remember");
      await wallet.rememberPasskey(r.output, r.credentialId);
    } catch (error) {
      if (error instanceof PasskeyUnsupported) setSupported(false);
      setNote(error instanceof PasskeyUnsupported ? "This browser doesn't support passkey unlock. You can use this device's key instead." : "The passkey didn't complete.");
    }
  };
  return (
    <section className={styles.card} aria-label="Remember this device">
      <h2 className={styles.cardTitle}>Remember this device</h2>
      <p className={styles.note}>Unlock here next time without signing. Your account stays encrypted on this device and never leaves it.</p>
      <div className={styles.row}>
        {supported ? <button type="button" className="btn btn-sm btn-primary" onClick={() => void withPasskey()}>Use a passkey</button> : null}
        <button type="button" className="btn btn-sm" onClick={() => void wallet.rememberDevice()}>Use this device&apos;s key</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { rememberDismissed = true; setHidden(true); }}>Not now</button>
      </div>
      {note ? <p className="notice" role="status">{note}</p> : null}
    </section>
  );
}

export function AccountSettings() {
  const { status, remembered } = usePrivate();
  if (status === "checking" || status === "no_wallet") return null;
  return (
    <section className={styles.card} aria-label="Private account">
      <h2 className={styles.cardTitle}>Private account</h2>
      <p className={styles.note}>{EXPLAIN} Locks automatically after 15 minutes without activity, unless an operation is running. Disconnecting or switching your wallet locks it too.</p>
      <div className={styles.row}>
        {status === "unlocked" ? <button type="button" className="btn" onClick={() => void wallet.lock()}>Lock now</button> : null}
        {remembered ? <button type="button" className="btn btn-ghost" onClick={() => void wallet.forgetRemembered()}>Forget this device</button> : null}
      </div>
      <RememberCard />
      <DeviceLoss />
      <ScanCheck />
    </section>
  );
}

type ScanCheckResult = Awaited<ReturnType<typeof wallet.scanCheck>>;

/**
 * Shown only with ?scancheck=1 in the address. Compares the full record scan with the faster one on this device and shows
 * whether they found the same things. Counts and timings only; nothing is sent anywhere.
 */
function ScanCheck() {
  const [enabled] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("scancheck") === "1");
  const [result, setResult] = useState<ScanCheckResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { status, view } = usePrivate();
  if (!enabled) return null;
  if (status !== "unlocked") return <button type="button" className="btn btn-sm" onClick={() => void ensureAccount()}>Open account to run the scan check</button>;
  if (!view?.unlocked) return <p className={styles.note}>Your account is loading. The scan check appears when your balance shows.</p>;
  const run = async () => {
    setBusy(true);
    setFailed(null);
    try {
      setResult(await wallet.scanCheck());
    } catch (error) {
      setFailed(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.stack} data-testid="scan-check">
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run()}>{busy ? "Checking, this can take a few minutes" : "Run scan check"}</button>
      {result ? <p className="notice" role="status">{`${result.match ? "MATCH" : "MISMATCH"}: ${result.addresses} addresses, ${result.notes} notes, ${result.locks} locks, ${result.positions} positions, ${result.claims} claims. Full scan ${(result.fullMs / 1000).toFixed(1)} s, new scan ${(result.fastMs / 1000).toFixed(1)} s.`}</p> : null}
      {failed ? <p className="field-error" role="alert">{failed}</p> : null}
    </div>
  );
}

/** The wallet's own short reason, so a failure says what actually went wrong. */
function isRejection(err: unknown): boolean {
  return err instanceof Error && (err.name === "UserRejectedRequestError" || /rejected|denied/i.test(err.message));
}

/** viem's short message plus the wallet's own words (`details`), which is where wallets say what they actually refused. */
function walletDetail(err: unknown): string {
  if (err instanceof Error) {
    const short = ("shortMessage" in err && typeof err.shortMessage === "string" ? err.shortMessage : err.message).split("\n")[0]!.replace(/\.$/, "");
    const details = "details" in err && typeof err.details === "string" ? err.details.split("\n")[0]!.replace(/\.$/, "") : "";
    return (details && details !== short ? `${short} (${details})` : short).slice(0, 220);
  }
  return "unknown error";
}
