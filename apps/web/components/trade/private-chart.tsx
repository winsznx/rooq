"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CandlestickSeries, LineSeries, createChart, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { chartTheme, cssVar } from "@/lib/chart-theme";
import { CANDLE_RESOLUTIONS, RESOLUTION_LABEL, alignToCandles, candleCoinFor, type CandleResolution } from "@/lib/candles/candles";
import { useCandles } from "@/lib/candles/use-candles";
import type { PricePoint } from "@/lib/private/types";
import { Segmented } from "../primitives";
import styles from "./trade.module.css";

export interface ChartLevel {
  readonly key: string;
  readonly label: string;
  readonly price: number;
  readonly tone: "entry" | "liquidation";
}

type ChartStyle = "candles" | "line";

const RESOLUTION_OPTIONS = CANDLE_RESOLUTIONS.map((value) => ({ value, label: RESOLUTION_LABEL[value] }));
const STYLE_OPTIONS = [
  { value: "candles" as const, label: "Candles" },
  { value: "line" as const, label: "Line" },
];

function candleColors() {
  const up = cssVar("--rq-positive");
  const down = cssVar("--rq-negative");
  return { upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down };
}

/**
 * Hyperliquid candles for the market, with Rooq's oracle price drawn on top. Trades, funding and liquidation use the
 * oracle, so entry and liquidation levels attach to its line. Markets Hyperliquid doesn't list show the oracle alone.
 */
export function PrivateChart({ symbol, history, levels }: { symbol: string; history: readonly PricePoint[]; levels: readonly ChartLevel[] }) {
  const [resolution, setResolution] = useState<CandleResolution>("15m");
  const [style, setStyle] = useState<ChartStyle>("candles");
  const hasFeed = candleCoinFor(symbol) !== null;
  const { data, isError } = useCandles(symbol, resolution);
  const candles = useMemo(() => data?.candles ?? [], [data]);
  const withCandles = candles.length > 0;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const closeRef = useRef<ISeriesApi<"Line"> | null>(null);
  const oracleRef = useRef<ISeriesApi<"Line"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, { autoSize: true, ...chartTheme(), layout: { ...chartTheme().layout, attributionLogo: true }, crosshair: { mode: 1 } });
    candleRef.current = chart.addSeries(CandlestickSeries, { ...candleColors(), priceLineVisible: false });
    closeRef.current = chart.addSeries(LineSeries, { color: cssVar("--rq-ink"), lineWidth: 2, priceLineVisible: false, visible: false });
    // The oracle line has no axis tag: the header shows the price, and a tag would cover the candles' own last-price tag.
    oracleRef.current = chart.addSeries(LineSeries, { color: cssVar("--rq-accent"), lineWidth: 1, lineStyle: 2, lastValueVisible: false, priceLineVisible: false });
    chartRef.current = chart;
    const observer = new MutationObserver(() => {
      chart.applyOptions({ ...chartTheme(), layout: { ...chartTheme().layout, attributionLogo: true } });
      candleRef.current?.applyOptions(candleColors());
      closeRef.current?.applyOptions({ color: cssVar("--rq-ink") });
      oracleRef.current?.applyOptions({ color: cssVar("--rq-accent") });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      closeRef.current = null;
      oracleRef.current = null;
      linesRef.current = [];
    };
  }, []);

  useEffect(() => {
    candleRef.current?.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    closeRef.current?.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    chartRef.current?.timeScale().fitContent();
  }, [candles]);

  useEffect(() => {
    candleRef.current?.applyOptions({ visible: withCandles && style === "candles" });
    closeRef.current?.applyOptions({ visible: withCandles && style === "line" });
    // Without candles the oracle line is the chart, so it gets full weight and its own axis tag.
    oracleRef.current?.applyOptions(withCandles ? { lineWidth: 1, lineStyle: 2, lastValueVisible: false } : { lineWidth: 2, lineStyle: 0, lastValueVisible: true });
  }, [style, withCandles]);

  // With candles, the oracle line is resampled onto the candles' own times (one point per candle, inside their range), so
  // it can't crowd the time axis or stretch the scale. The candle size the data came back for is the one used to bucket.
  const candleResolution = data?.resolution ?? resolution;
  useEffect(() => {
    const points = withCandles ? alignToCandles(history, candles.map((c) => c.time), candleResolution) : history.map((p) => ({ time: p.time, value: p.price }));
    oracleRef.current?.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    if (!withCandles) chartRef.current?.timeScale().fitContent();
  }, [history, candles, withCandles, candleResolution]);

  useEffect(() => {
    const series = oracleRef.current;
    if (!series) return;
    linesRef.current.forEach((l) => series.removePriceLine(l));
    linesRef.current = levels.map((l) => series.createPriceLine({ price: l.price, title: l.label, color: cssVar(l.tone === "liquidation" ? "--rq-negative" : "--rq-ink-tertiary"), lineWidth: 1, lineStyle: 2, axisLabelVisible: true }));
  }, [levels]);

  const source = !hasFeed ? "Rooq oracle price" : isError && !withCandles ? "Candles are briefly unavailable. Showing Rooq's oracle price." : "Candles: Hyperliquid market data. Dashed line: Rooq's oracle, used for every trade.";

  return (
    <section className={styles.chart} aria-label="Price chart">
      <div className={styles.chartHead}>
        {hasFeed ? (
          <div className={styles.chartControls}>
            <Segmented label="Candle size" options={RESOLUTION_OPTIONS} value={resolution} onChange={setResolution} />
            <Segmented label="Chart style" options={STYLE_OPTIONS} value={style} onChange={setStyle} />
          </div>
        ) : null}
        <span className={`t-small muted ${styles.chartSource}`}>{source}</span>
      </div>
      <div className={styles.chartBody}>
        <div ref={containerRef} className={styles.chartCanvas} />
      </div>
    </section>
  );
}
