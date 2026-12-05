"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Disclosure } from "@rooq/private-sdk";
import { StateBlock } from "@/components/primitives";
import { COMPETITION_API, competitionInfo, enter, leaderboard, pct, type CompetitionInfo } from "@/lib/competition";
import { ensureAccount, wallet } from "@/lib/private/client";
import { PRIVATE_CHAIN_ID } from "@/lib/private/config";
import { keyForMarket } from "@/lib/private/markets";
import type { PositionView } from "@/lib/private/types";
import { Named } from "@/lib/private/named";
import { formatFixed } from "@rooq/sdk";
import { Offline, PageHead, styles, useView } from "./kit";

/** Round 1's prizes, in USD, paid to the X account named on the board after a DM from it confirms the entry. */
const PRIZES = ["$150", "$50", "$30", "$10 each for 4th to 10th"] as const;

/** Return and margin are always shown, so the board can rank and the minimum can be checked; the rest is the trader's call. */
const REQUIRED: Disclosure = { returnOnMargin: true, margin: true, pnl: false, market: false, side: false, size: false, entry: false };

const date = (s: number): string => new Date(s * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** Every network's collateral is a 6-decimal test dollar. Networks with different minimums are listed one by one. */
function minimumMargin(info: CompetitionInfo): string {
  const amounts = info.chains.map((c) => `$${formatFixed(BigInt(c.minMargin), 6, 0)}`);
  return new Set(amounts).size === 1 ? amounts[0]! : info.chains.map((c, i) => `${amounts[i]} on ${c.name}`).join(", ");
}

function Rules({ info }: { info: CompetitionInfo }) {
  return (
    <section className={styles.card} aria-labelledby="rules">
      <h2 id="rules" className={styles.cardTitle}>How it works</h2>
      <ul className={styles.note} style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
        <li>{`Open between ${date(info.startsAt)} and ${date(info.endsAt)}, on ${info.chains.map((c) => c.name).join(", ")}. Test funds only.`}</li>
        <li>Trade private perps, then enter your closed trades here. Each one is a zero-knowledge proof made on your device.</li>
        <li>{`Each trade needs at least ${minimumMargin(info)} in margin.`}</li>
        <li>The board ranks your best single trade by return on margin. You pick which trades to enter, because nobody, us included, can link your trades together.</li>
        <li>A proof shows the return and the margin. Your position, your addresses and the close transaction stay private. You can choose to show more.</li>
        <li>{`Prizes: ${PRIZES.join(", ")}. We confirm winners by DM from the X account on the board before paying.`}</li>
      </ul>
    </section>
  );
}

function Board() {
  const board = useQuery({ queryKey: ["competition", "board"], queryFn: leaderboard, refetchInterval: 30_000 });
  return (
    <section className={styles.card} aria-labelledby="board">
      <h2 id="board" className={styles.cardTitle}>Leaderboard</h2>
      {board.isPending ? <p className={styles.note}>Loading the board.</p> : board.isError ? <p className={styles.note}>The board can&apos;t be reached right now.</p> : board.data.length === 0 ? (
        <p className={styles.note}>No entries yet. The first proven trade takes the top spot.</p>
      ) : (
        <div className="table-scroll">
          <table className="table" data-testid="competition-board">
            <thead>
              <tr><th scope="col">#</th><th scope="col">Trader</th><th scope="col" className="n">Best trade</th><th scope="col" className="n">Trades entered</th></tr>
            </thead>
            <tbody>
              {board.data.map((s) => (
                <tr key={s.handle}>
                  <td className="num">{s.rank}</td>
                  <td><a href={`https://x.com/${s.handle}`} target="_blank" rel="noreferrer">@{s.handle}</a></td>
                  <td className="n num">{pct(s.bestReturnBps)}</td>
                  <td className="n num">{s.trades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function returnOf(p: PositionView): number | null {
  const payout = p.outcome?.payout;
  if (payout === null || payout === undefined || p.takerMargin === 0n) return null;
  return Number(((payout - p.takerMargin) * 10_000n) / p.takerMargin);
}

function Entry({ info }: { info: CompetitionInfo }) {
  const view = useView();
  const queries = useQueryClient();
  const [handle, setHandle] = useState("");
  const [extra, setExtra] = useState({ market: false, side: false, pnl: false });
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const chain = info.chains.find((c) => c.chainId === PRIVATE_CHAIN_ID) ?? null;
  const submit = useMutation({
    mutationFn: async (positionId: string) => {
      const receipt = await wallet.tradeReceipt(positionId, { ...REQUIRED, ...extra }, { id: info.id, handle, minLeaf: chain!.minLeaf });
      return enter(handle, receipt);
    },
    onSuccess: (r, positionId) => {
      setResults((s) => ({ ...s, [positionId]: { ok: true, text: `Entered at ${pct(r.returnBps)}.` } }));
      void queries.invalidateQueries({ queryKey: ["competition", "board"] });
    },
    onError: (error, positionId) => setResults((s) => ({ ...s, [positionId]: { ok: false, text: error instanceof Named || error instanceof Error ? error.message : "That didn't go through. Try again." } })),
  });

  if (!chain) return <StateBlock kind="empty" title="This network isn't in this round" body={`This round runs on ${info.chains.map((c) => c.name).join(", ")}.`} />;
  if (!view) return null;
  if (!view.unlocked) {
    return <StateBlock kind="locked" title="Open your account to enter" body="Your closed trades are read on this device." actions={<button type="button" className="btn btn-sm" onClick={() => void ensureAccount()}>Open account</button>} />;
  }
  const ended = view.positions.filter((p) => p.side === "taker" && p.status !== "open");
  const handleOk = /^@?[A-Za-z0-9_]{1,15}$/.test(handle.trim());
  return (
    <section className={styles.card} aria-labelledby="enter">
      <h2 id="enter" className={styles.cardTitle}>Enter your trades</h2>
      <label className="field">
        <span className="field-label">Your X handle</span>
        <span className="input-wrap"><input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@handle" autoComplete="off" spellCheck={false} /></span>
      </label>
      <div className={styles.receiptFields}>
        <span className={styles.note}>Also show:</span>
        {([["market", "Market"], ["side", "Long or short"], ["pnl", "Profit or loss"]] as const).map(([k, label]) => (
          <label key={k} className={styles.check}>
            <input type="checkbox" checked={extra[k]} onChange={(e) => setExtra({ ...extra, [k]: e.target.checked })} />
            {label}
          </label>
        ))}
      </div>
      {ended.length === 0 ? (
        <p className={styles.note}>No closed trades on this account yet. Trades opened after the start count.</p>
      ) : (
        <ul className={styles.ledger}>
          {ended.map((p) => {
            const r = returnOf(p);
            const result = results[p.id];
            return (
              <li key={p.id} className={styles.rowLine} style={{ alignItems: "center" }}>
                <span>{`${p.isShort ? "Short" : "Long"} ${formatFixed(p.size, 18, 4)} ${keyForMarket(p.market) ?? `market ${p.market}`}`}{r !== null ? <span className="num">{`, ${pct(r)}`}</span> : null}</span>
                <span className={styles.row}>
                  {result ? <span className={styles.badge} data-tone={result.ok ? "ok" : "bad"}>{result.text}</span> : null}
                  <button type="button" className="btn btn-sm" disabled={!handleOk || submit.isPending || result?.ok === true} onClick={() => submit.mutate(p.id)}>
                    {submit.isPending && submit.variables === p.id ? "Proving…" : "Prove and enter"}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.note}>The proof is made in your browser and tied to the handle above, so it can&apos;t be entered under anyone else&apos;s name.</p>
    </section>
  );
}

export function Competition() {
  const view = useView();
  const info = useQuery({ queryKey: ["competition", "info"], queryFn: competitionInfo, enabled: COMPETITION_API !== null, staleTime: 300_000 });
  const head = { title: "Testers competition", sub: "Trade privately for a week. The best traders get paid, and positions stay off the chain." };
  if (!COMPETITION_API) return <div className={styles.page}><PageHead {...head} /><StateBlock kind="empty" title="No competition is running" body="Watch @rooqtrade for the next round." /></div>;
  if (!view) return <Offline {...head} shape="list" />;
  return (
    <div className={styles.page}>
      <PageHead title={info.data?.title ?? head.title} sub={head.sub} />
      {info.isError ? <StateBlock kind="unavailable" title="The competition can't be reached" body="Try again in a moment." /> : null}
      {info.data ? <Rules info={info.data} /> : null}
      {info.data ? <Entry info={info.data} /> : null}
      <Board />
    </div>
  );
}
