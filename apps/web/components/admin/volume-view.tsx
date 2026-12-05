"use client";

import type { AdminVolume, AdminVolumeNetwork } from "@rooq/private-sdk/admin";
import { StateBlock } from "@/components/primitives";
import { useAdminRange, useAdminVolume } from "@/lib/admin/hooks";
import styles from "@/app/admin/admin.module.css";
import { USD_FORMAT } from "./chart-formats";
import { count, usd } from "./format";
import { Kpi, KpiStrip } from "./kpi";
import { SlicePanel } from "./money-panels";
import { AdminPageHead } from "./page-head";
import { RANGE_LABEL } from "./range-label";
import { TimeChart, type ChartSeries } from "./time-chart";

const layers = (s: AdminVolume["hourly"]): ChartSeries[] => [
  { id: "perps", label: "Perps", tone: "accent", kind: "bar", points: s.perps },
  { id: "spot", label: "Spot", tone: "muted", kind: "bar", points: s.spot },
];

const STATE: Record<AdminVolumeNetwork["state"], { readonly label: string; readonly tone: "positive" | "warning" | "neutral" }> = {
  ok: { label: "Up to date", tone: "positive" },
  indexing: { label: "Indexing", tone: "neutral" },
  unavailable: { label: "Can't be reached", tone: "warning" },
};

/** Says what a partial total leaves out, so it's never read as a quiet day. */
export function missingVolume(networks: readonly AdminVolumeNetwork[]): string | null {
  const parts = networks.flatMap((n) => {
    if (n.state === "unavailable") return [`${n.network} can't be reached, so none of its trades are counted.`];
    if (n.state === "indexing") return [`${n.network} is still indexing, with ${count(n.pending)} to go.`];
    return [];
  });
  return parts.length === 0 ? null : parts.join(" ");
}

function gaps(n: AdminVolumeNetwork): string {
  const parts = [n.unpriced > 0 ? `${count(n.unpriced)} unpriced` : null, n.unreadable > 0 ? `${count(n.unreadable)} unreadable` : null].filter((p) => p !== null);
  return parts.length === 0 ? "None" : parts.join(", ");
}

function NetworksTable({ networks }: { networks: readonly AdminVolumeNetwork[] }): React.JSX.Element {
  return (
    <div className="table-scroll">
      <table className="table">
        <caption className="sr-only">Trading volume per network</caption>
        <thead>
          <tr>
            <th scope="col">Network</th>
            <th scope="col">Status</th>
            <th scope="col" className="n">
              Last hour
            </th>
            <th scope="col" className="n">
              Last 24 hours
            </th>
            <th scope="col" className="n">
              All time
            </th>
            <th scope="col" className="n">
              Trades
            </th>
            <th scope="col" className="n">
              Not counted
            </th>
          </tr>
        </thead>
        <tbody>
          {networks.map((n) => (
            <tr key={n.network}>
              <th scope="row">{n.network}</th>
              <td>
                <span className="pill" data-tone={STATE[n.state].tone}>
                  {STATE[n.state].label}
                </span>
              </td>
              <td className="n">{usd(n.totals?.lastHourUsd)}</td>
              <td className="n">{usd(n.totals?.last24hUsd)}</td>
              <td className="n">{usd(n.totals?.allTimeUsd)}</td>
              <td className="n">{count(n.totals ? n.trades : null)}</td>
              <td className="n">{n.totals ? gaps(n) : count(null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarketsTable({ data }: { data: AdminVolume }): React.JSX.Element {
  if (data.markets.length === 0) return <StateBlock kind="empty" title="No trades yet" />;
  return (
    <>
      <div className="table-scroll">
        <table className="table">
          <caption className="sr-only">Trading volume per market</caption>
          <thead>
            <tr>
              <th scope="col">Market</th>
              <th scope="col">Network</th>
              <th scope="col">Type</th>
              <th scope="col" className="n">
                In range
              </th>
              <th scope="col" className="n">
                Last 24 hours
              </th>
              <th scope="col" className="n">
                All time
              </th>
              <th scope="col" className="n">
                Trades
              </th>
            </tr>
          </thead>
          <tbody>
            {data.markets.map((m) => (
              <tr key={`${m.network}:${m.venue}:${m.id}`}>
                <th scope="row">{m.label}</th>
                <td>{m.network}</td>
                <td>{m.venue === "perps" ? "Perps" : "Spot"}</td>
                <td className="n">{usd(m.inRangeUsd)}</td>
                <td className="n">{usd(m.last24hUsd)}</td>
                <td className="n">{usd(m.allTimeUsd)}</td>
                <td className="n">{count(m.trades)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.tableNote}>An open and a close are two trades. In a quiet market these totals are one person&apos;s position size, so don&apos;t share them.</p>
    </>
  );
}

export function VolumeView(): React.JSX.Element {
  const range = useAdminRange();
  const volume = useAdminVolume(range);
  const d = volume.data;
  const missing = d ? missingVolume(d.networks) : null;
  return (
    <>
      <AdminPageHead
        title="Volume"
        lede="Every private trade on every network since its first one, in test dollars. Each fill counts once. Only this page has these numbers."
      />
      {missing ? (
        <p className="notice" role="status">
          {missing}
        </p>
      ) : null}
      <KpiStrip label="Trading volume totals" columns={5}>
        <Kpi label="All time" value={d ? usd(d.totals.allTimeUsd) : undefined} sub="Perps and spot" />
        <Kpi label="Last 24 hours" value={d ? usd(d.totals.last24hUsd) : undefined} />
        <Kpi label="Last hour" value={d ? usd(d.totals.lastHourUsd) : undefined} />
        <Kpi label="Perps" value={d ? usd(d.split.perpsUsd) : undefined} sub={RANGE_LABEL[range]} trend={d?.daily.perps} />
        <Kpi label="Spot" value={d ? usd(d.split.spotUsd) : undefined} sub={RANGE_LABEL[range]} trend={d?.daily.spot} />
      </KpiStrip>
      <SlicePanel title="By hour, last 7 days" query={volume}>
        {(data) => <TimeChart title="Trading volume by hour" bucket="hour" format={USD_FORMAT} plain stacked series={layers(data.hourly)} />}
      </SlicePanel>
      <SlicePanel title="By day" query={volume}>
        {(data) => <TimeChart title="Trading volume by day" bucket="day" format={USD_FORMAT} plain stacked series={layers(data.daily)} />}
      </SlicePanel>
      <SlicePanel title="By network" query={volume}>
        {(data) => <NetworksTable networks={data.networks} />}
      </SlicePanel>
      <SlicePanel title="By market" query={volume}>
        {(data) => <MarketsTable data={data} />}
      </SlicePanel>
    </>
  );
}
