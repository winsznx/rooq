"use client";

import { useMutation } from "@tanstack/react-query";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { checkReceipts, checkTradeReceiptBody, isTradeReceipt, receiptsIn, type CheckedReceipt, type CheckedTradeReceipt } from "@/lib/inspect/receipt-check";
import { PUBLIC_CHAIN } from "@/lib/network";
import styles from "./inspect.module.css";

const FAILURE_TEXT: Record<Exclude<CheckedReceipt, { ok: true }>["reason"], string> = {
  MALFORMED: "This isn't a Rooq receipt.",
  OTHER_DEPLOYMENT: "This receipt is for a different Rooq deployment, so it can't be checked here.",
  NO_SUCH_LEAF: "That leaf doesn't exist on chain yet.",
  MISMATCH: "Doesn't match the chain. The token, amount or leaf in this receipt was changed, or it was never real.",
  NOT_CONFIGURED: "Receipt checks aren't available on this build.",
};

const TRADE_FAILURE_TEXT: Record<Exclude<CheckedTradeReceipt, { ok: true }>["reason"], string> = {
  MALFORMED: "This isn't a Rooq trade receipt, or the file was edited.",
  OTHER_DEPLOYMENT: "This receipt is for a different Rooq deployment, so it can't be checked here.",
  UNKNOWN_ROOT: "The receipt points at a tree state this Rooq pool never had.",
  BAD_PROOF: "The proof doesn't hold. Something in this receipt was changed after it was made, or it was never real.",
  WRONG_STATEMENT: "This receipt was made for someone else.",
  OUTSIDE_WINDOW: "This receipt was made for a different time window.",
  NOT_CONFIGURED: "Receipt checks aren't available on this build.",
};

type Checked = { readonly kind: "notes"; readonly notes: CheckedReceipt[] } | { readonly kind: "trade"; readonly trade: CheckedTradeReceipt } | null;

async function checkText(raw: string): Promise<Checked> {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (isTradeReceipt(body)) return { kind: "trade", trade: await checkTradeReceiptBody(body) };
  const receipts = receiptsIn(raw);
  return receipts ? { kind: "notes", notes: await checkReceipts(receipts) } : null;
}

function TradeResult({ r }: { r: CheckedTradeReceipt }) {
  if (!r.ok) {
    return (
      <div className={styles.public} data-testid="trade-receipt-result">
        <h3 style={{ margin: 0 }}>Not confirmed</h3>
        <p className={styles.note}>{TRADE_FAILURE_TEXT[r.reason]}</p>
      </div>
    );
  }
  const rows = [
    ["Return on margin", r.returnPct], ["Profit or loss", r.pnl], ["Market", r.market], ["Side", r.side], ["Size", r.size], ["Entry", r.entry], ["Margin", r.margin],
  ] as const;
  return (
    <div className={styles.private} data-testid="trade-receipt-result">
      <h3 style={{ margin: 0 }}>Proven trade{r.returnPct ? <>: <span className="num">{r.returnPct}</span></> : null}</h3>
      <dl className={styles.note} style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 16px", margin: "8px 0" }}>
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: "contents" }}>
            <dt>{label}</dt>
            <dd style={{ margin: 0 }} className={value ? "num" : "muted"}>{value ?? "Not shared"}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>
        A zero-knowledge proof that the holder of this position closed it on Rooq with this result. The position, the trader&apos;s
        addresses and the close transaction stay private{r.boundTo === "a presenter" ? ", and the proof is tied to the person it was made for" : ""}.
      </p>
    </div>
  );
}

export function ReceiptCheckView() {
  const [text, setText] = useState("");
  const check = useMutation({ mutationFn: checkText });

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    check.mutate(text);
  }

  async function load(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    setText(raw);
    check.mutate(raw);
  }

  return (
    <section className="stack" style={{ "--gap": "16px" } as React.CSSProperties} aria-labelledby="receipt-check">
      <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
        <h2 id="receipt-check" className="t-section">Check a receipt</h2>
        <p className="muted" style={{ maxWidth: "64ch" }}>
          Someone sent you a Rooq receipt? Check it against the chain. A note receipt shows the token, amount and leaf of each private note in it.
          A trade receipt shows only the results its owner chose to share. Neither shows the sender&apos;s address or other activity.
        </p>
      </div>
      <form className="stack" style={{ "--gap": "12px" } as React.CSSProperties} onSubmit={submit}>
        <label className="field">
          <span className="field-label">Receipt file</span>
          <input type="file" accept="application/json,.json" onChange={(e) => void load(e)} />
        </label>
        <label className="field">
          <span className="field-label">Or paste it</span>
          <span className="input-wrap">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} spellCheck={false} style={{ width: "100%", resize: "vertical" }} placeholder='{ "receipts": [ … ] }' />
          </span>
        </label>
        <div>
          <button type="submit" className="btn btn-primary" disabled={text.trim() === "" || check.isPending}>{check.isPending ? "Checking…" : "Check receipt"}</button>
        </div>
      </form>
      {check.error ? <p className="notice" data-tone="negative">{`Couldn't reach ${PUBLIC_CHAIN.name}. Try again in a moment.`}</p> : null}
      {check.data === null ? <p className="notice" data-tone="negative">{FAILURE_TEXT.MALFORMED}</p> : null}
      {check.data?.kind === "trade" ? <TradeResult r={check.data.trade} /> : null}
      {check.data?.kind === "notes" ? (
        <ul className="stack" style={{ "--gap": "12px", listStyle: "none", padding: 0, margin: 0 } as React.CSSProperties} data-testid="receipt-results">
          {check.data.notes.map((r, i) =>
            r.ok ? (
              <li key={i} className={styles.private}>
                <h3 style={{ margin: 0 }}>On chain: <span className="num">{r.amount}</span></h3>
                <p className={styles.note}>
                  {r.origin === "deposit" ? "A deposit into Rooq" : "A private note"} at leaf <span className="num">{r.leafIndex}</span> of the Rooq pool. The
                  amount matches what the contract stored.
                </p>
              </li>
            ) : (
              <li key={i} className={styles.public}>
                <h3 style={{ margin: 0 }}>Not confirmed{r.leafIndex !== null ? ` (leaf ${r.leafIndex})` : ""}</h3>
                <p className={styles.note}>{FAILURE_TEXT[r.reason]}</p>
              </li>
            ),
          )}
        </ul>
      ) : null}
      <p className="muted t-small">
        A receipt proves a note with this token and amount was created on Rooq. It doesn&apos;t prove who holds it now or that it hasn&apos;t been spent.
        The check runs in your browser against the public chain.
      </p>
    </section>
  );
}
