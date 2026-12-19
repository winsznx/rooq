"use client";

import { useState } from "react";
import { APP_URL } from "@rooq/config";
import { StateBlock, Tabs, tabId, tabPanelId } from "@/components/primitives";
import { txUrl } from "@/lib/env";
import type { ActivityEntry } from "@/lib/private/types";
import { ensureAccount } from "@/lib/private/client";
import { ACTIVITY_FILTER_LABELS, ACTIVITY_FILTERS, matchesFilter, type ActivityFilter } from "@/lib/private/activity-filter";
import { useAccountLoadingText, IconRow, Line, Offline, PageHead, PV, ServiceNotice, styles, SyncBadge, useAccountLoading, useView } from "./kit";
import { ShareTradeResult } from "./trade-receipt";

const INSPECT_LABEL = `${new URL(APP_URL).host}/inspect`;

function saveReceipt(entry: ActivityEntry) {
  const file = {
    title: entry.title, detail: entry.detail, block: entry.block?.toString() ?? null, tx: entry.tx, fields: entry.fields, receipts: entry.receipts,
    note: entry.receipts.length > 0
      ? `Anyone can check the notes in this receipt against the chain at ${APP_URL}/inspect. Each one shows a token, an amount and a leaf. It doesn't include your keys, your address or your other activity.`
      : "A receipt you chose to export. It doesn't include your keys or other activity, and nothing in it can be checked on chain.",
  };
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rooq-receipt-${entry.id.replace(/[^a-z0-9-]/gi, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function Body() {
  const view = useView();
  const loading = useAccountLoading();
  const loadingText = useAccountLoadingText();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const head = { title: "Private activity", sub: "Rebuilt on this device from chain data with your keys. Nobody else can read these details." };
  if (!view) return <Offline {...head} shape="list" />;
  return (
    <div className={styles.page}>
      <PageHead {...head} actions={<SyncBadge />} />
      <ServiceNotice />
      {loading ? (
        <StateBlock kind="loading" title="Loading your activity" body={loadingText} />
      ) : !view.unlocked ? (
        <StateBlock kind="locked" title="Your activity is private" body="Open your account to rebuild it on this device." actions={<button type="button" className="btn btn-sm" onClick={() => void ensureAccount()}>Open account</button>} />
      ) : view.activity.length === 0 ? (
        <StateBlock kind="empty" title="No activity yet" body="Shield funds to start." />
      ) : (
        <>
        <Tabs group="act" label="Filter activity" className="seg-wrap" value={filter} onChange={setFilter} tabs={ACTIVITY_FILTERS.map((f) => ({ value: f, label: `${ACTIVITY_FILTER_LABELS[f]} (${view.activity.filter((e) => matchesFilter(e, f)).length})` }))} />
        <div role="tabpanel" id={tabPanelId("act", filter)} aria-labelledby={tabId("act", filter)}>
        {!view.activity.some((e) => matchesFilter(e, filter)) ? <StateBlock kind="empty" title={`Nothing under ${ACTIVITY_FILTER_LABELS[filter]} yet`} /> : null}
        <ol className={styles.ledger} data-testid="activity-list">
          {view.activity.filter((e) => matchesFilter(e, filter)).map((e) => (
            <li key={e.id}>
              <details>
                <summary>
                  <span className={styles.row}><IconRow view={view} icons={e.icons} /><strong><PV plain>{e.title}</PV></strong></span>
                  <span className="muted t-small">{e.block !== null ? `Block ${e.block}` : ""}</span>
                </summary>
                <div className={styles.ledgerBody}>
                  <p className={styles.note}>{e.detail}</p>
                  {e.fields.map((f) => <Line key={f.label} label={f.label}><PV>{f.value}</PV></Line>)}
                  {e.tx ? <Line label="Settlement">{txUrl(e.tx) ? <a href={txUrl(e.tx)!} target="_blank" rel="noreferrer">{`${e.tx.slice(0, 10)}…`}</a> : <span className="num">{`${e.tx.slice(0, 10)}…`}</span>}</Line> : null}
                  <p className={styles.note}>{e.tx ? "That link shows the proof landed. It doesn't show this trade." : ""}</p>
                  <button type="button" className="btn btn-sm" onClick={() => saveReceipt(e)}>Save this receipt</button>
                  {e.tradeReceiptPosition ? <ShareTradeResult positionId={e.tradeReceiptPosition} /> : null}
                </div>
              </details>
            </li>
          ))}
        </ol>
        </div>
        </>
      )}
      <p className={styles.note}>Private receipts are decrypted locally. Saving one writes a single file, for you to share by hand. Whoever you send it to can check the amounts at {INSPECT_LABEL}.</p>
    </div>
  );
}

export function PrivateActivity() {
  return <Body />;
}
