"use client";

import { useState } from "react";
import { formatFixed, parseDecimal } from "@rooq/sdk";
import { StateBlock } from "@/components/primitives";
import { AmountField } from "@/components/funds/amount-field";
import type { ListedMarket } from "@/lib/private/market-list";
import { useSlippageBps } from "@/lib/preferences";
import { setTicketSide, useTicketSide } from "@/lib/ticket-side";
import { ceilDiv, fee as feeOf, liquidationPrice, margin as marginOf, slip } from "@/lib/private/math";
import { ensureAccount, usePrivate, wallet } from "@/lib/private/client";
import type { LockView, MarketView, PrivateView } from "@/lib/private/types";
import { amountText, balanceOf, countdown, ExpiryPicker, IconRow, Line, PrivateUnavailable, PV, px, qty, styles, tokenOf, useView, withAccount } from "./kit";
import { ShieldDialog } from "./funds";
import { PositionCard, PositionDialog } from "./positions";

/** Chart lines for the open position, only while the account is open and values are shown. */
export function usePrivateLevels(market: MarketView | null, hidden: boolean) {
  const view = useView();
  if (!market || !view?.unlocked || hidden) return [];
  const p = view.positions.find((x) => x.market === market.id && x.status === "open" && x.side === "taker");
  if (!p) return [];
  const liq = liquidationPrice(p.isShort, p.size, p.entry, p.takerMargin, market.mmrWad, market.scale);
  const out: { key: string; label: string; price: number; tone: "entry" | "liquidation" }[] = [{ key: "entry", label: "Entry", price: Number(p.entry) / 1e18, tone: "entry" }];
  if (liq !== null) out.push({ key: "liq", label: "Est. liq.", price: liq, tone: "liquidation" });
  return out;
}

export function PrivatePerpsTicket({ m }: { m: ListedMarket }) {
  const view = useView();
  if (!view) return <PrivateUnavailable />;
  if (!m.market) return <StateBlock kind="empty" title={`Private perps aren't open for ${m.symbol} yet`} body="Market data stays available here." />;
  return <Ticket key={m.market.id.toString()} view={view} m={m.market} symbol={m.symbol} routeKey={m.key} />;
}

const WAD = 10n ** 18n;
const BPS = 10_000n;
const PERCENTS = [25, 50, 75, 100] as const;

/** The market's leverage cap in tenths (1 / initial margin). At the cap, sizeFor trims the size so the fee still fits. */
export function maxLeverageTenths(imrWad: bigint): number {
  if (imrWad <= 0n) return 10;
  return Math.max(10, Number((10n * WAD) / imrWad));
}

/** Margin kept back from sizing so a fill still clears initial margin after the mark drifts while the order waits. */
const DRIFT_HEADROOM_BPS = 50n;

/**
 * Position size for a margin and leverage at a price. The coordinator only fills a taker whose margin, after the fee,
 * covers initial margin plus the loss from entering at the fill price instead of the mark. The fill can be anywhere up to
 * the limit, so the size is trimmed until initial margin and the fee at the worse of mark and limit, plus the entry loss
 * at the limit, fit inside the margin less a small drift headroom. Without the entry loss an order at the leverage cap
 * can never match.
 */
export function sizeFor(marginValue: bigint, leverageTenths: number, mark: bigint, limit: bigint, m: Pick<MarketView, "imrWad" | "takerFeeBps" | "scale">): bigint {
  if (mark <= 0n || marginValue <= 0n) return 0n;
  const worse = limit > mark ? limit : mark;
  const slipPerUnit = limit > mark ? limit - mark : mark - limit;
  const budget = marginValue - (marginValue * DRIFT_HEADROOM_BPS) / BPS;
  const requiredFor = (s: bigint) => marginOf(s, worse, m.imrWad, m.scale) + feeOf(s, limit, m.takerFeeBps, m.scale) + ceilDiv(s * slipPerUnit, WAD * m.scale);
  let size = (marginValue * BigInt(leverageTenths) * m.scale * WAD) / (10n * mark);
  // Rounding up in the requirement can leave it a unit over after one trim, so trim until it fits.
  for (let i = 0; i < 6 && size > 0n; i++) {
    const required = requiredFor(size);
    if (required <= budget) break;
    size = (size * budget) / required - 1n;
  }
  return size > 0n ? size : 0n;
}

function Ticket({ view, m, symbol, routeKey }: { view: PrivateView; m: MarketView; symbol: string; routeKey: string }) {
  const { status } = usePrivate();
  const slippageBps = useSlippageBps();
  const side = useTicketSide();
  const setSide = setTicketSide;
  const [marginText, setMarginText] = useState("");
  const [lev, setLev] = useState(10);
  const [expiry, setExpiry] = useState(3_600n);
  const [note, setNote] = useState<string | null>(null);
  const [repriced, setRepriced] = useState<{ isShort: boolean; mark: bigint } | null>(null);
  const [checking, setChecking] = useState(false);
  const [shieldOpen, setShieldOpen] = useState(false);
  const token = tokenOf(view, m.collateral);
  const unlocked = status === "unlocked";
  const isShort = side === "short";
  const maxLev = maxLeverageTenths(m.imrWad);
  const leverage = Math.min(Math.max(lev, 10), maxLev);
  const marginInput = parseDecimal(marginText, token.decimals);
  const awaitingConfirm = repriced !== null && repriced.isShort === isShort;
  const mark = awaitingConfirm ? repriced.mark : m.mark;
  const limit = mark ? slip(mark, isShort, BigInt(slippageBps)) : null;
  const size = mark && limit && marginInput ? sizeFor(marginInput, leverage, mark, limit, m) : null;
  const im = mark && size ? marginOf(size, mark, m.imrWad, m.scale) : null;
  const fee = limit && size ? feeOf(size, limit, m.takerFeeBps, m.scale) : null;
  const required = im !== null && fee !== null ? im + fee : null;
  const free = balanceOf(view, m.collateral);
  const overBalance = unlocked && marginInput !== null && marginInput > free;
  // One order spends at most two notes from one address. The rest of the balance has to be combined first.
  const spendable = view.balances.find((b) => b.asset.toLowerCase() === m.collateral.toLowerCase())?.largestSpendable ?? 0n;
  const fragmented = unlocked && marginInput !== null && !overBalance && marginInput > spendable;
  const tooBig = size !== null && size > m.maxPairSize;
  const ready = size !== null && size > 0n && !tooBig && marginInput !== null && required !== null && marginInput >= required && !overBalance && !fragmented && limit !== null;
  const liq = mark && size && size > 0n && marginInput !== null && fee !== null ? liquidationPrice(isShort, size, mark, marginInput - fee, m.mmrWad, m.scale) : null;
  const notionalValue = mark && size ? (size * mark) / WAD / m.scale : null;

  const setPercent = (pct: number) => {
    const cap = spendable < free ? spendable : free;
    const value = pct === 100 ? cap : (cap * BigInt(pct)) / 100n;
    setMarginText(value > 0n ? formatFixed(value, token.decimals, Math.min(token.decimals, 2), { group: false }) : "");
  };
  const fitLargest = () => {
    if (!mark) return;
    const notional = (m.maxPairSize * mark) / WAD / m.scale;
    const needed = (notional * 10n) / BigInt(leverage) + 1n;
    const withFee = needed + (notional * m.takerFeeBps) / BPS + 1n;
    setMarginText(formatFixed(withFee, token.decimals, Math.min(token.decimals, 2), { group: false }));
  };

  const go = async () => {
    if (!ready || size === null || marginInput === null || limit === null) return;
    setNote(null);
    setChecking(true);
    let latest: bigint | null;
    try {
      latest = await wallet.readMark(m.id);
    } catch {
      setNote("Rooq couldn't read the latest price, so nothing was sent. Try again.");
      return;
    } finally {
      setChecking(false);
    }
    if (latest === null) {
      setNote("The price is out of date. New positions are blocked until it refreshes.");
      return;
    }
    if (isShort ? latest < limit : latest > limit) {
      setRepriced({ isShort, mark: latest });
      return;
    }
    setRepriced(null);
    const latestLimit = slip(latest, isShort, BigInt(slippageBps));
    // Never worse than the price on screen, which is what the user agreed to.
    const orderLimit = (isShort ? latestLimit > limit : latestLimit < limit) ? latestLimit : limit;
    void wallet.start({ t: "perpOpen", market: m.id, isShort, size, margin: marginInput, limit: orderLimit, expiry }, `Open ${side} ${formatFixed(size, 18, 4)} ${symbol}`, `/app/trade/${routeKey}?mode=perps`).then(() => {
      setNote("Order sent. It waits for a maker, and Operations tracks it while you move around.");
      setMarginText("");
    });
  };

  const sideLabel = `${isShort ? "Short" : "Long"} ${symbol}`;
  let cta: { label: string; disabled: boolean; onClick: () => void; hint: string | null };
  if (status === "no_wallet") cta = { label: "Connect wallet", disabled: false, onClick: () => void ensureAccount(), hint: "You sign once. Nothing to write down." };
  else if (!unlocked) cta = { label: "Open private account", disabled: status === "checking", onClick: () => void ensureAccount(), hint: "One signature. Your trades stay private." };
  else if (free === 0n) cta = { label: `Add ${token.symbol}`, disabled: false, onClick: () => setShieldOpen(true), hint: "Shield test funds into your private balance first. Free test money, no real value." };
  else cta = { label: awaitingConfirm ? "Confirm new price" : checking ? "Checking the price" : sideLabel, disabled: !ready || !m.markFresh || checking, onClick: () => withAccount(go), hint: null };

  const marginError = marginInput !== null && required !== null && marginInput < required ? `Needs at least ${amountText(view, m.collateral, required)}` : overBalance ? "More than your private balance." : null;

  return (
    <div className={styles.stack}>
      <div className="side" role="group" aria-label="Direction">
        {(["long", "short"] as const).map((s) => (
          <button key={s} type="button" data-side={s} aria-pressed={side === s} onClick={() => setSide(s)}>
            {s === "long" ? "Long" : "Short"}
          </button>
        ))}
      </div>

      <div className={styles.stack} style={{ gap: 6 }}>
        <AmountField label="Margin" value={marginText} onChange={setMarginText} decimals={token.decimals} unit={token.symbol} balanceLabel={unlocked ? "Available" : undefined} balance={unlocked ? free : undefined} onMax={unlocked ? () => setPercent(100) : undefined} error={marginError} />
        {unlocked && free > 0n ? (
          <div className={styles.row} role="group" aria-label="Use part of your balance">
            {PERCENTS.map((pct) => (
              <button key={pct} type="button" className="chip" onClick={() => setPercent(pct)}>{pct === 100 ? "Max" : `${pct}%`}</button>
            ))}
          </div>
        ) : null}
      </div>

      <div className={styles.stack} style={{ gap: 6 }}>
        <label className="field-label" htmlFor={`lev-${m.id}`}>
          <span>Leverage</span>
          <span className="num">{`${(leverage / 10).toFixed(1)}x`}</span>
        </label>
        <input id={`lev-${m.id}`} type="range" min={10} max={maxLev} step={1} value={leverage} onChange={(e) => setLev(Number(e.target.value))} className={styles.slider} aria-valuetext={`${(leverage / 10).toFixed(1)}x`} />
        <div className={styles.sliderScale} aria-hidden>
          <span>1x</span>
          <span>{`${(maxLev / 10).toFixed(1)}x max`}</span>
        </div>
      </div>

      <div>
        <Line label="Position">{size !== null && size > 0n && notionalValue !== null ? `${qty(size)} ${symbol}, ${amountText(view, m.collateral, notionalValue, 2)}` : "-"}</Line>
        <Line label="Est. entry">{mark ? px(mark) : "Unavailable"}</Line>
        <Line label="Liq. price">{liq !== null && liq > 0 ? liq.toLocaleString("en-US", { maximumFractionDigits: liq < 10 ? 4 : 2 }) : "-"}</Line>
        <Line label="Worst price you accept">{limit ? px(limit) : "-"}</Line>
        <Line label="Fee, at most">{fee !== null ? amountText(view, m.collateral, fee, 2) : "-"}</Line>
        <Line label="Close spread, at most">{m.maxCloseSpreadBps !== null ? `${Number(m.maxCloseSpreadBps) / 100}%` : "Set by your maker"}</Line>
      </div>

      <div className={styles.stack} style={{ gap: 6 }}>
        <span className="field-label"><span>Fill by</span></span>
        <ExpiryPicker value={expiry} onChange={setExpiry} />
      </div>

      {tooBig ? (
        <div className="notice" data-tone="warning" role="alert">
          <p>{`The largest position in this market is ${qty(m.maxPairSize)} ${symbol}.`}</p>
          <button type="button" className="btn btn-sm" onClick={fitLargest}>Use the largest size</button>
        </div>
      ) : null}
      {fragmented ? (
        <div className="notice" data-tone="warning" role="alert" data-testid="fragmented">
          <p>{`Up to ${amountText(view, m.collateral, spendable, 2)} can go into one order right now. The rest of your balance is in separate pieces from earlier trades. Combine merges them, a step at a time, and you can place this order when it's done.`}</p>
          <button type="button" className="btn btn-sm" onClick={() => void wallet.start({ t: "combine", asset: m.collateral }, `Combine ${token.symbol} notes`, "/app/portfolio")}>Combine my balance</button>
        </div>
      ) : null}
      {!m.markFresh ? <p className="notice" data-tone="warning" role="alert">The price is out of date. New positions are blocked until it refreshes.</p> : null}
      {note ? <p className="notice" role="status">{note}</p> : null}
      {awaitingConfirm && limit !== null ? (
        <div className="notice" data-tone="warning" role="alert" data-testid="price-moved">
          <p>The price moved to {px(repriced.mark)}. Your worst price is now {px(limit)}. Nothing has been sent.</p>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRepriced(null)}>Keep editing</button>
        </div>
      ) : null}

      <button type="button" className="btn btn-primary btn-lg btn-block" data-testid="ticket-cta" disabled={cta.disabled} onClick={cta.onClick}>{cta.label}</button>
      <p className={styles.hint}>{cta.hint ?? "If no maker fills it by then, your margin comes back."}</p>

      <details className={styles.howItWorks}>
        <summary>How matching works</summary>
        <p className={styles.note}>Rooq locks your margin privately and waits for a maker. A match isn&apos;t guaranteed. If nothing matches by the time you picked, your funds come back.{m.maxCloseSpreadBps !== null ? " When you close, the price is the mark less your maker's close spread, which this market caps at the figure above." : ""} Prices here come from a test price relay run by one operator.</p>
      </details>

      <ShieldDialog open={shieldOpen} onOpenChange={setShieldOpen} />
    </div>
  );
}

export function LockRow({ l, view }: { l: LockView; view: PrivateView }) {
  const left = view.chainNow !== null ? l.expiry - view.chainNow : 0n;
  const m = view.markets.find((x) => x.id === l.market);
  return (
    <div className={styles.rowLine} data-testid="lock-row" data-status={l.status}>
      <span className={styles.row}>
        <IconRow view={view} icons={l.role === "taker" || l.role === "maker" ? [{ market: l.market }] : [{ asset: l.asset }]} />
        {l.role === "taker" ? `${l.isShort ? "Short" : "Long"} ${m?.label ?? l.market} lock` : l.role === "maker" ? `Maker backing, ${m?.label ?? l.market}` : l.role === "swap" ? "Swap intent" : "Liquidity lock"}
      </span>
      <span className={styles.row}>
        <PV>{amountText(view, l.asset, l.amount, 2)}</PV>
        {l.status === "queued" ? <span className={styles.badge}>Entering the tree</span> : null}
        {l.status === "live" ? <span className={styles.badge}>{`Expires in ${countdown(left)}`}</span> : null}
        {l.status === "expired" ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void wallet.start({ t: "release", lock: l.id }, "Refund expired lock", "/app/portfolio")}>Refund</button>
        ) : null}
      </span>
    </div>
  );
}

/** Positions and open locks in the trade tray. Masked until the account opens; nothing public is shown instead. */
export function PrivateTray({ market, kind }: { market: MarketView | null; kind: "positions" | "locks" | "history" }) {
  const view = useView();
  const { status } = usePrivate();
  const [managing, setManaging] = useState<string | null>(null);
  if (status !== "unlocked" || !view) {
    return <StateBlock kind="locked" title="Your positions are private" body="Open your account to see them here." actions={<button type="button" className="btn btn-sm" onClick={() => void ensureAccount()}>Open account</button>} />;
  }
  if (kind === "locks") {
    const locks = view.locks.filter((l) => (l.role === "taker" || l.role === "maker") && (!market || l.market === market.id) && (l.status === "live" || l.status === "queued" || l.status === "expired"));
    return locks.length === 0 ? <StateBlock kind="empty" title="Nothing waiting for a match" body="Orders wait here until a maker fills them. If none does in time, the margin comes back." /> : <div className={styles.stack} style={{ padding: 12 }}>{locks.map((l) => <LockRow key={l.id} l={l} view={view} />)}</div>;
  }
  if (kind === "history") {
    const ended = view.positions.filter((p) => (!market || p.market === market.id) && p.status !== "open");
    return ended.length === 0 ? <StateBlock kind="empty" title="No closed trades yet" body="Closed and liquidated positions in this market show here, with a share card for each." /> : <div className={styles.stack} style={{ padding: 12 }}>{ended.map((p) => <PositionCard key={p.id} p={p} onOpen={() => undefined} />)}</div>;
  }
  const positions = view.positions.filter((p) => (!market || p.market === market.id) && p.status === "open");
  return (
    <div className={styles.stack} style={{ padding: 12 }}>
      {positions.length === 0 ? <StateBlock kind="empty" title="No open position in this market" body="Your next trade here will show in this tab." /> : positions.map((p) => <PositionCard key={p.id} p={p} onOpen={() => setManaging(p.id)} />)}
      <PositionDialog id={managing} onClose={() => setManaging(null)} />
    </div>
  );
}
