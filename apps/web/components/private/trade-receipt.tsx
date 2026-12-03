"use client";

import { useState } from "react";
import type { Disclosure, TradeReceipt } from "@rooq/private-sdk";
import { wallet } from "@/lib/private/client";
import { Named } from "@/lib/private/named";
import { styles } from "./kit";

/** What a shared result can show, in the order the trader reads it. Return on margin is on by default; the rest is opt-in. */
const FIELDS: readonly { readonly key: keyof Disclosure; readonly label: string }[] = [
  { key: "returnOnMargin", label: "Return on margin" },
  { key: "pnl", label: "Profit or loss" },
  { key: "market", label: "Market" },
  { key: "side", label: "Long or short" },
  { key: "size", label: "Size" },
  { key: "entry", label: "Entry price" },
  { key: "margin", label: "Margin" },
];

const START: Disclosure = { returnOnMargin: true, pnl: false, market: false, side: false, size: false, entry: false, margin: false };

export function download(receipt: TradeReceipt, name: string): void {
  const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Proves the result of one ended position on this device and saves it as a file. The proof shows only the ticked fields;
 * the position, your addresses and the close transaction stay private, and two receipts can't be linked.
 */
export function ShareTradeResult({ positionId }: { positionId: string }) {
  const [disclosure, setDisclosure] = useState<Disclosure>(START);
  const [state, setState] = useState<{ t: "idle" } | { t: "proving" } | { t: "error"; message: string }>({ t: "idle" });
  const nothing = FIELDS.every((f) => !disclosure[f.key]);

  async function make() {
    setState({ t: "proving" });
    try {
      const receipt = await wallet.tradeReceipt(positionId, disclosure, null);
      download(receipt, `rooq-trade-receipt-${positionId.replace(/[^a-z0-9]/gi, "-")}.json`);
      setState({ t: "idle" });
    } catch (error) {
      setState({ t: "error", message: error instanceof Named || error instanceof Error ? error.message : "The receipt couldn't be made. Try again." });
    }
  }

  return (
    <fieldset className={styles.receiptPicker}>
      <legend>Share this result</legend>
      <p className={styles.note}>
        Makes a zero-knowledge proof of this trade on your device. It shows only what you tick. Your position, your addresses and
        the close transaction stay private, and nobody can link it to your other trades.
      </p>
      <div className={styles.receiptFields}>
        {FIELDS.map((f) => (
          <label key={f.key} className={styles.check}>
            <input type="checkbox" checked={disclosure[f.key]} onChange={(e) => setDisclosure({ ...disclosure, [f.key]: e.target.checked })} />
            {f.label}
          </label>
        ))}
      </div>
      <button type="button" className="btn btn-sm" disabled={nothing || state.t === "proving"} onClick={() => void make()}>
        {state.t === "proving" ? "Proving on this device…" : "Save trade receipt"}
      </button>
      {state.t === "error" ? <p className={styles.note} role="alert">{state.message}</p> : null}
    </fieldset>
  );
}
