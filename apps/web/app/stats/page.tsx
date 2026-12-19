import type { Metadata } from "next";
import { PublicPage } from "@/components/public/public-chrome";
import { formatCount, formatUsd, loadStats, type Windowed } from "@/lib/stats";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Stats",
  description: "Rooq's trading volume, trades and value shielded, as totals across every market on each test network.",
  alternates: { canonical: "/stats" },
};

function WindowCells({ value, format }: { value: Windowed | null; format: (n: number | null) => string }) {
  return (
    <>
      <td className="n">{format(value?.last24h ?? null)}</td>
      <td className="n">{format(value?.last7d ?? null)}</td>
      <td className="n">{format(value?.allTime ?? null)}</td>
    </>
  );
}

export default async function StatsPage() {
  const stats = await loadStats();
  const { combined } = stats;
  return (
    <PublicPage>
      <section className="container stack" style={{ paddingTop: 48, paddingBottom: 48, "--gap": "16px" } as React.CSSProperties}>
        <div className="row between wrap">
          <h1 className="t-page">Stats</h1>
          <span className="tag" data-tone="test">Testnet</span>
        </div>
        <p className="muted" style={{ margin: 0, maxWidth: "70ch" }}>
          Totals only. Rooq never shows activity per market or per trader, because in a quiet market that could reveal a position. All figures are from test networks, where assets have no real-world value.
        </p>

        <h2 className="t-section">All networks</h2>
        <div className="panel panel-pad">
          <dl className="facts" data-ruled="true">
            <div><dt>Volume, last 24 hours</dt><dd>{formatUsd(combined.volumeUsd?.last24h ?? null)}</dd></div>
            <div><dt>Volume, last 7 days</dt><dd>{formatUsd(combined.volumeUsd?.last7d ?? null)}</dd></div>
            <div><dt>Volume, all time</dt><dd>{formatUsd(combined.volumeUsd?.allTime ?? null)}</dd></div>
            <div><dt>Trades, all time</dt><dd>{formatCount(combined.trades?.allTime ?? null)}</dd></div>
            <div><dt>Value shielded now</dt><dd>{formatUsd(combined.shieldedUsd)}</dd></div>
            <div><dt>Live markets</dt><dd>{formatCount(combined.liveMarkets)}</dd></div>
            {stats.competition ? (
              <div><dt>Testers competition, round 1</dt><dd>{`${formatCount(stats.competition.players)} players, ${formatCount(stats.competition.qualified)} qualified`}</dd></div>
            ) : null}
          </dl>
        </div>

        <h2 className="t-section">By network</h2>
        <div className="panel table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Network</th>
                <th scope="col" className="n">Volume, 24h</th>
                <th scope="col" className="n">Volume, 7d</th>
                <th scope="col" className="n">Volume, all time</th>
                <th scope="col" className="n">Trades, 24h</th>
                <th scope="col" className="n">Trades, 7d</th>
                <th scope="col" className="n">Trades, all time</th>
                <th scope="col" className="n">Value shielded</th>
                <th scope="col" className="n">Live markets</th>
                <th scope="col" className="n">Wallets</th>
              </tr>
            </thead>
            <tbody>
              {stats.rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">
                    {r.label}
                    {r.reachable ? null : <span className="t-small faint">{" (not available right now)"}</span>}
                    {r.partial ? <span className="t-small faint">{" (still counting)"}</span> : null}
                  </th>
                  <WindowCells value={r.volumeUsd} format={formatUsd} />
                  <WindowCells value={r.trades} format={formatCount} />
                  <td className="n">{formatUsd(r.shieldedUsd)}</td>
                  <td className="n">{formatCount(r.liveMarkets)}</td>
                  <td className="n">{formatCount(r.wallets)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="t-small faint" style={{ margin: 0 }}>
          Value shielded is what the private pool holds, which is public on-chain. Wallets counts distinct public addresses that shielded or received a withdrawal on that network. Figures refresh every minute
          {stats.asOf ? `, last read ${new Date(stats.asOf * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}.
        </p>
      </section>
    </PublicPage>
  );
}
