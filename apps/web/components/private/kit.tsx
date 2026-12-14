"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { formatFixed } from "@rooq/sdk";
import { HideValuesToggle } from "@/components/account/summary";
import { AssetEmblem, Skeleton } from "@/components/primitives";
import { CHAIN_CONFIG } from "@/lib/env";
import { useHideValues } from "@/lib/preferences";
import { marketArtwork, tokenArtwork } from "@/lib/private/assets";
import { ensureAccount, usePrivate, wallet } from "@/lib/private/client";
import { NOT_DEPLOYED } from "@/lib/private/deployment-pin";
import type { MarketView, OpIcon, PrivateView, TokenInfo } from "@/lib/private/types";
import styles from "./private.module.css";

export { styles };

export function useView(): PrivateView | null {
  return usePrivate().view;
}

/** Shown while an open account reads its chain data for the first time, which after a reload starts from the beginning. */
export const ACCOUNT_LOADING = "Loading your account from chain data. The first load after a reload can take a minute on a slow connection.";

/** The account is open, but its own view hasn't arrived yet, so "open your account" would be the wrong thing to say. */
export function useAccountLoading(): boolean {
  const { status, view } = usePrivate();
  return status === "unlocked" && view !== null && !view.unlocked;
}

/** What to say while an open account loads: how far it has read, or that the read failed and is being retried. */
export function useAccountLoadingText(): string {
  const { view, progress } = usePrivate();
  if (view?.sync.error) return "Your account couldn't read the chain data yet. It retries on its own; keep this page open.";
  if (progress && progress.total > 0) return `Loading your account from chain data: ${Math.min(progress.loaded, progress.total).toLocaleString()} of ${progress.total.toLocaleString()} entries. The first load after a reload can take a minute.`;
  return ACCOUNT_LOADING;
}

/** A private section's note before the account's data is here: still loading, or the account isn't open yet. */
export function LockedNote({ children }: { children: ReactNode }) {
  const text = useAccountLoadingText();
  return <p className={styles.note}>{useAccountLoading() ? text : children}</p>;
}

export function tokenOf(view: PrivateView, asset: Hex | string): TokenInfo {
  const low = asset.toLowerCase();
  return view.tokens.find((t) => t.address.toLowerCase() === low) ?? { address: asset as Hex, symbol: `${asset.slice(0, 6)}…`, name: "Unknown token", decimals: 18 };
}

export function amountText(view: PrivateView, asset: Hex | string, value: bigint, precision = 4): string {
  const t = tokenOf(view, asset);
  return `${formatFixed(value, t.decimals, precision)} ${t.symbol}`;
}

export function balanceOf(view: PrivateView, asset: Hex | string): bigint {
  return view.balances.find((b) => b.asset.toLowerCase() === asset.toLowerCase())?.free ?? 0n;
}

export const px = (v: bigint | null | undefined): string => (v === null || v === undefined ? "Unavailable" : formatFixed(v, 18, 2));
export const qty = (v: bigint | null | undefined, precision = 4): string => (v === null || v === undefined ? "Unavailable" : formatFixed(v, 18, precision));

/** A private figure: masked with no account or when locked, otherwise behind the eye toggle. */
export function PV({ children, plain = false }: { children: ReactNode; plain?: boolean }) {
  const hidden = useHideValues();
  const { status } = usePrivate();
  const masked = hidden || status !== "unlocked";
  return (
    <span className={styles.glass} data-masked={masked} data-plain={plain}>
      {masked ? "••••••" : children}
    </span>
  );
}

export function TokenIcon({ view, asset, size = 24 }: { view: PrivateView; asset: string; size?: 24 | 32 | 40 }) {
  const a = tokenArtwork(tokenOf(view, asset));
  return <AssetEmblem logoUrl={a.logoUrl} assetClass={a.assetClass} size={size} label={a.label} />;
}

export function MarketIcon({ market, size = 24 }: { market: bigint; size?: 24 | 32 | 40 }) {
  const a = marketArtwork(market);
  return <AssetEmblem logoUrl={a.logoUrl} assetClass={a.assetClass} size={size} label={a.label} />;
}

export function TokenPair({ view, token0, token1 }: { view: PrivateView; token0: string; token1: string }) {
  return (
    <span className={styles.iconPair}>
      <TokenIcon view={view} asset={token0} />
      <TokenIcon view={view} asset={token1} />
    </span>
  );
}

export function IconRow({ view, icons }: { view: PrivateView; icons: readonly OpIcon[] }) {
  if (icons.length === 0) return null;
  return (
    <span className={styles.iconPair}>
      {icons.map((i, n) => (i.market !== undefined ? <MarketIcon key={n} market={i.market} /> : i.asset ? <TokenIcon key={n} view={view} asset={i.asset} /> : null))}
    </span>
  );
}

/** A symbol with its logo, for selectors and rows. */
export function TokenLabel({ view, asset }: { view: PrivateView; asset: string }) {
  return (
    <span className={styles.tokenLabel}>
      <TokenIcon view={view} asset={asset} />
      {tokenOf(view, asset).symbol}
    </span>
  );
}

/** Runs an action, opening account setup first if it's needed. What the person typed stays where it is. */
export const withAccount = (action: () => void | Promise<void>) => {
  void ensureAccount().then((ok) => {
    if (ok) void action();
  });
};

/** No market data yet: quietly loading, or a true "unreachable" once the worker has tried. */
export function PrivateUnavailable() {
  const { offline } = usePrivate();
  if (!offline) return <LoadingCards shape="card" />;
  if (offline === NOT_DEPLOYED) return <p className="notice" role="status">{NOT_DEPLOYED_COPY}</p>;
  return <p className="notice" data-tone="warning" role="alert">The private services can&apos;t be reached, so this can&apos;t be shown right now. Nothing falls back to a public path.</p>;
}

/** The arrangement of a page's cards, so its placeholder takes the same boxes the content will. */
export type PageShape = "card" | "list" | "split" | "form";

function CardSkeleton({ rows }: { rows: number }) {
  return (
    <div className={styles.card}>
      <Skeleton width={140} height={14} />
      <div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className={styles.rowLine}>
            <Skeleton width={i % 2 ? 96 : 136} height={12} />
            <Skeleton width={72} height={12} />
          </div>
        ))}
      </div>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className={styles.card} style={{ maxWidth: 640 }}>
      <Skeleton width={160} height={14} />
      {[0, 1, 2].map((i) => (
        <div key={i} className={styles.stack}>
          <Skeleton width={88} height={12} />
          <Skeleton width="100%" height={44} />
        </div>
      ))}
      <Skeleton width="100%" height={48} round />
    </div>
  );
}

function LoadingCards({ shape }: { shape: PageShape }) {
  return (
    <div className={shape === "split" ? styles.split : styles.stack} aria-busy="true">
      <span className="sr-only" role="status">Loading</span>
      {shape === "form" ? <FormSkeleton /> : <CardSkeleton rows={shape === "card" ? 3 : 5} />}
      {shape === "list" || shape === "split" ? <CardSkeleton rows={3} /> : null}
    </div>
  );
}

/** A private page before its view loads: the real heading, then placeholders in the page's own layout. */
export function Offline({ title, sub, shape }: { title: string; sub: string; shape: PageShape }) {
  const { offline } = usePrivate();
  return (
    <div className={styles.page}>
      <PageHead title={title} sub={sub} />
      {offline ? <PrivateUnavailable /> : <LoadingCards shape={shape} />}
    </div>
  );
}

export function Eye() {
  return <HideValuesToggle />;
}

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={styles.head}>
      <div className={styles.stack}>
        <h1 className={styles.title}>{title}</h1>
        {sub ? <p className={styles.lede}>{sub}</p> : null}
      </div>
      <div className={styles.row}>
        {actions}
        <Eye />
      </div>
    </div>
  );
}

export function Line({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.rowLine}>
      <span>{label}</span>
      <span className={styles.rowValue}>{children}</span>
    </div>
  );
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.stat}>
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

const SYNC_COPY: Record<string, string> = {
  READ_UNAVAILABLE: "The private read service isn't answering",
  RELAYER_UNAVAILABLE: "The relayer isn't answering",
  NETWORK_UNREACHABLE: "The network can't be reached",
  ROOT_MISMATCH: "The read service disagreed with the tree this wallet built",
  CHAIN_MISMATCH: "The read service served data the chain doesn't have",
  DEPLOYMENT_MISMATCH: "The read service named different Rooq contracts than this site trusts",
  SYNC_FAILED: "This wallet couldn't update",
  [NOT_DEPLOYED]: `Rooq isn't deployed on ${CHAIN_CONFIG.name} yet`,
};

/** Shown in place of market data while this build's deployment pin is still zero. */
export const NOT_DEPLOYED_COPY = `Rooq isn't deployed on ${CHAIN_CONFIG.name} yet. Markets, balances and trading open once the contracts are live.`;

/** Accepted root, block and freshness (DATA-02). A failed refresh keeps the last values but says they are stale. */
export function SyncBadge() {
  const view = useView();
  if (!view) return null;
  const { sync } = view;
  if (sync.error) return <span className={styles.row}><span className={styles.badge} data-tone="bad">{`Stale: ${SYNC_COPY[sync.error] ?? sync.error}`}</span><RefreshButton /></span>;
  const lag = sync.queueLength - sync.processed;
  return (
    <span className={styles.row}>
      <span className={styles.badge} data-tone="ok" title={sync.root ?? undefined}>
        {`Synced to block ${sync.head?.toString() ?? "?"}${lag > 0 ? `, ${lag} entries entering the tree` : ""}`}
      </span>
      <RefreshButton />
    </span>
  );
}

/** Reads the chain again now, inside the app, so nobody needs the browser's reload (which drops the open account). */
function RefreshButton() {
  const { status } = usePrivate();
  const [busy, setBusy] = useState(false);
  if (status !== "unlocked") return null;
  const refresh = async () => {
    setBusy(true);
    try {
      await wallet.syncNow();
    } catch (error) {
      console.warn("rooq: refresh didn't start", error);
    } finally {
      window.setTimeout(() => setBusy(false), 1_500);
    }
  };
  return <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void refresh()}>{busy ? "Refreshing" : "Refresh"}</button>;
}

/** Shown on an old deployment: the account still reads, and this is how a tester gets their money onto the new one. */
const MOVE_FUNDS_COPY = "Rooq's private testnet is moving to a new deployment. What you see here is your money on the old one, which this version of the site can read but not move. To move your funds, withdraw them to your wallet on the previous version of the site, then move money in again once the new deployment is live.";

export function ServiceNotice() {
  const view = useView();
  if (!view) return null;
  return (
    <>
      {view.legacy ? <p className="notice" data-tone="warning" role="status" data-testid="move-funds">{MOVE_FUNDS_COPY}</p> : null}
      {view.sync.error ? (
        <p className="notice" data-tone="warning" role="alert">
          {`${SYNC_COPY[view.sync.error] ?? view.sync.error}. Figures below are from the last good read. Private actions won't run until this clears, and nothing falls back to a public path.`}
        </p>
      ) : null}
    </>
  );
}

export function Unavailable({ what }: { what: string }) {
  return (
    <p className="notice" role="status">
      {`${what} is unavailable until your wallet finishes reading the chain.`}
    </p>
  );
}

export function RelayLabel() {
  return <span className="tag" data-tone="test" style={{ justifySelf: "start" }}>TEST price relay, single operator</span>;
}

export function useMarket(id: bigint): MarketView | null {
  const view = useView();
  return useMemo(() => view?.markets.find((m) => m.id === id) ?? null, [view, id]);
}

export function countdown(seconds: bigint): string {
  const s = seconds < 0n ? 0n : seconds;
  const d = s / 86_400n;
  const h = (s % 86_400n) / 3_600n;
  const m = (s % 3_600n) / 60n;
  if (d > 0n) return `${d}d ${h}h`;
  if (h > 0n) return `${h}h ${m}m`;
  return `${m}m ${s % 60n}s`;
}

export const EXPIRIES = [
  { label: "15 min", seconds: 900n },
  { label: "1 hour", seconds: 3_600n },
  { label: "24 hours", seconds: 86_400n },
] as const;

export function ExpiryPicker({ value, onChange }: { value: bigint; onChange: (v: bigint) => void }) {
  return (
    <div className={styles.row}>
      {EXPIRIES.map((e) => (
        <button key={e.label} type="button" className="chip" aria-pressed={value === e.seconds} onClick={() => onChange(e.seconds)}>
          {e.label}
        </button>
      ))}
    </div>
  );
}
