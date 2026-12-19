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
import { formatFixed, shortAddress } from "@rooq/sdk";
import { useAccountLoadingText, Offline, PageHead, styles, useAccountLoading, useView } from "./kit";

/** Round 1's prizes, in USD, paid to the X account named on the board after a DM from it confirms the entry. */
const PRIZES = ["$150", "$50", "$30", "$10 each for 4th to 10th"] as const;

/** Return and margin are always shown, so the board can rank and the minimum can be checked; the rest is the trader's call. */
const REQUIRED: Disclosure = { returnOnMargin: true, margin: true, pnl: false, market: false, side: false, size: false, entry: false };

/** Round times are shown in UTC everywhere, so a visitor's own clock can't move the deadline. */
const utc = (s: number): string => `${new Date(s * 1000).toLocaleString("en-GB", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} UTC`;

const networkName = (name: string): string => name.replace(/ testnet$/i, "");

/** Every network's collateral is a 6-decimal test dollar. Networks with different minimums are listed one by one. */
function minimumMargin(info: CompetitionInfo): string {
  const amounts = info.chains.map((c) => `$${formatFixed(BigInt(c.minMargin), 6, 0)}`);
  return new Set(amounts).size === 1 ? amounts[0]! : info.chains.map((c, i) => `${amounts[i]} on ${c.name}`).join(", ");
}

function Rules({ info }: { info: CompetitionInfo }) {
  return (
    <section className={styles.card} aria-labelledby="rules">
      <h2 id="rules" className={styles.cardTitle}>How it works</h2>
      <dl className={styles.facts}>
        <div className={styles.fact}><dt>Open until</dt><dd>{utc(info.endsAt)}<small>{`Started ${utc(info.startsAt)}`}</small></dd></div>
        <div className={styles.fact}><dt>Networks</dt><dd>{info.chains.map((c) => networkName(c.name)).join(", ")}<small>Testnet, test funds only</small></dd></div>
        <div className={styles.fact}><dt>Minimum margin</dt><dd>{minimumMargin(info)}<small>Per trade</small></dd></div>
        <div className={styles.fact}><dt>Prizes</dt><dd>{PRIZES.slice(0, 3).join(", ")}<small>{PRIZES[3]}</small></dd></div>
      </dl>
      <ol className={styles.steps}>
        <li><p>Trade a private perp and close it. <span>Only trades opened after the start count.</span></p></li>
        <li><p>Prove it below with your X handle. <span>The proof is made on your device. Enter at least 3 trades to be eligible for a prize.</span></p></li>
        <li><p>{info.postUrl ? <>Quote <a href={info.postUrl} target="_blank" rel="noreferrer">the round&apos;s post</a> with your result.</> : "Share your result on X."} <span>The button appears next to your entered trade.</span></p></li>
      </ol>
      <p className={styles.note}>Score is your average return on margin across your best 10 entered trades, so a steady record beats one lucky trade. The questions below explain how it&apos;s worked out.</p>
      <p className={styles.note}>The board shows your handle and results only. Your position, addresses and trades stay private, and nobody, us included, can link your trades together. We confirm winners by DM from the X account on the board before paying.</p>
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
              <tr><th scope="col">#</th><th scope="col">Trader</th><th scope="col" className="n">Score</th><th scope="col" className="n">Trades</th><th scope="col" className="n">Wins</th><th scope="col" className="n">Average</th><th scope="col" className="n">Best</th></tr>
            </thead>
            <tbody>
              {board.data.map((s) => (
                <tr key={s.handle}>
                  <td className="num">{s.rank}</td>
                  <td><a href={`https://x.com/${s.handle}`} target="_blank" rel="noreferrer">@{s.handle}</a>{s.eligible ? null : <span className={styles.note}>{` needs ${3 - s.trades} more`}</span>}</td>
                  <td className="n num">{pct(s.scoreBps)}</td>
                  <td className="n num">{s.trades}</td>
                  <td className="n num">{`${s.wins} of ${s.trades}`}</td>
                  <td className="n num">{pct(s.avgReturnBps)}</td>
                  <td className="n num">{pct(s.bestReturnBps)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Opens X with a quote of the round's post, carrying the proven return. */
function shareUrl(postUrl: string, returnBps: number): string {
  const text = `${pct(returnBps)} return on margin on @rooqtrade, proven with a zero-knowledge receipt. My position never touched the chain.`;
  return `https://x.com/intent/post?${new URLSearchParams({ text, url: postUrl }).toString()}`;
}

function returnOf(p: PositionView): number | null {
  const payout = p.outcome?.payout;
  if (payout === null || payout === undefined || p.takerMargin === 0n) return null;
  return Number(((payout - p.takerMargin) * 10_000n) / p.takerMargin);
}

/** Newest close first, so the trade someone just closed is at the top. One whose close isn't read yet is newer still. */
export function newestFirst(closed: readonly PositionView[]): PositionView[] {
  const at = (p: PositionView): bigint | null => p.outcome?.block ?? null;
  return [...closed].sort((a, b) => {
    const [x, y] = [at(a), at(b)];
    if (x === y) return 0;
    if (x === null) return -1;
    if (y === null) return 1;
    return x > y ? -1 : 1;
  });
}

function Entry({ info }: { info: CompetitionInfo }) {
  const view = useView();
  const loading = useAccountLoading();
  const loadingText = useAccountLoadingText();
  const queries = useQueryClient();
  const [handle, setHandle] = useState("");
  const [extra, setExtra] = useState({ market: false, side: false, pnl: false });
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string; returnBps?: number }>>({});
  const chain = info.chains.find((c) => c.chainId === PRIVATE_CHAIN_ID) ?? null;
  const submit = useMutation({
    mutationFn: async (positionId: string) => {
      const receipt = await wallet.tradeReceipt(positionId, { ...REQUIRED, ...extra }, { id: info.id, handle, minLeaf: chain!.minLeaf });
      return enter(handle, receipt);
    },
    onSuccess: (r, positionId) => {
      setResults((s) => ({ ...s, [positionId]: { ok: true, text: `Entered at ${pct(r.returnBps)}.`, returnBps: r.returnBps } }));
      void queries.invalidateQueries({ queryKey: ["competition", "board"] });
    },
    onError: (error, positionId) => setResults((s) => ({ ...s, [positionId]: { ok: false, text: error instanceof Named || error instanceof Error ? error.message : "That didn't go through. Try again." } })),
  });

  if (!chain) return <StateBlock kind="empty" title="This network isn't in this round" body={`This round runs on ${info.chains.map((c) => c.name).join(", ")}.`} />;
  if (!view) return null;
  if (loading) return <StateBlock kind="loading" title="Loading your trades" body={loadingText} />;
  if (!view.unlocked) {
    return <StateBlock kind="locked" title="Open your account to enter" body="Your closed trades are read on this device." actions={<button type="button" className="btn btn-sm" onClick={() => void ensureAccount()}>Open account</button>} />;
  }
  const ended = newestFirst(view.positions.filter((p) => p.side === "taker" && p.status !== "open"));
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
                <span>{`${p.isShort ? "Short" : "Long"} ${formatFixed(p.size, 18, 4)} ${keyForMarket(p.market) ?? `market ${p.market}`}`}{r !== null ? <span className="num">{`, ${pct(r)}`}</span> : null}{p.outcome?.tx ? <small className={styles.note}>{` Closed in ${shortAddress(p.outcome.tx)}`}</small> : null}</span>
                <span className={styles.row}>
                  {result ? <span className={styles.badge} data-tone={result.ok ? "ok" : "bad"}>{result.text}</span> : null}
                  {result?.ok && result.returnBps !== undefined && info.postUrl ? (
                    <a className="btn btn-sm" href={shareUrl(info.postUrl, result.returnBps)} target="_blank" rel="noreferrer">Quote it on X</a>
                  ) : null}
                  <button type="button" className="btn btn-sm" disabled={!handleOk || submit.isPending || result?.ok === true} onClick={() => submit.mutate(p.id)}>
                    {submit.isPending && submit.variables === p.id ? "Proving…" : "Prove and enter"}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.note}>The proof is made in your browser for the handle above. Only your best 10 entries count toward your score, so entries someone else adds under your handle can&apos;t lower it once you have 10.</p>
    </section>
  );
}

const QUESTIONS: readonly (readonly [string, string])[] = [
  ["How is the board ranked?", "By your score: the average return on margin across your best 10 entered trades. Each trade counts up to +100%, so one huge trade can't carry the board. Until you have more trades, your average is pulled toward zero, as if you had also made three flat trades. Ten good trades beat one lucky one."],
  ["How many trades do I need?", "At least 3 entered trades to be eligible for a prize. You show up on the board from your first entry, marked with how many more you need."],
  ["Which networks count?", "Robinhood Chain and BNB Chain. Every entry goes to the same board, wherever the trade was made."],
  ["Which trades count?", "Closed perp trades opened after the round started, with at least the minimum margin. Each trade can be entered once."],
  ["What do Wins and Average mean?", "Wins counts every trade entered under your handle. Average covers the best 10, the same trades as your score. Proofs can't be linked to each other, so nobody can see trades you didn't enter, us included."],
  ["What can others see about my trades?", "Your handle, return on margin and margin. Side, size, market, entry and your addresses stay private unless you choose to show them when you prove a trade."],
  ["Can I enter under more than one handle?", "One person, one handle. We confirm every winner by DM from the X account on the board before paying, and we can ask for a proof made live on that account."],
  ["When do winners get paid?", "After the round ends and each winner confirms by DM from the X account on the board."],
];

function Questions() {
  return (
    <section className={styles.card} aria-labelledby="questions">
      <h2 id="questions" className={styles.cardTitle}>Questions</h2>
      <ul className={styles.ledger}>
        {QUESTIONS.map(([q, a]) => (
          <li key={q}>
            <details>
              <summary><span>{q}</span></summary>
              <div className={styles.ledgerBody}><p className={styles.lede}>{a}</p></div>
            </details>
          </li>
        ))}
      </ul>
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
      <Board />
      {info.data ? <Entry info={info.data} /> : null}
      <Questions />
    </div>
  );
}
