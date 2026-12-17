"use client";

import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { candleCoinFor, type CandleResolution, type CandlesResponse } from "./candles";

const REFETCH_MS: Record<CandleResolution, number> = { "1m": 15_000, "5m": 30_000, "15m": 60_000, "1h": 120_000, "4h": 300_000, "1d": 600_000, "1w": 1_800_000 };

class CandlesUnavailable extends Error {
  override readonly name = "CandlesUnavailable";
  constructor(readonly status: number, readonly reasonCode: string | null) {
    super(`Candles unavailable (${status}${reasonCode ? ` ${reasonCode}` : ""})`);
  }
}

async function fetchCandles(symbol: string, resolution: CandleResolution, signal: AbortSignal): Promise<CandlesResponse> {
  const res = await fetch(`/api/candles?${new URLSearchParams({ symbol, resolution })}`, { signal, headers: { accept: "application/json" } });
  if (res.ok) return (await res.json()) as CandlesResponse;
  const body = (await res.json().catch(() => null)) as { reasonCode?: string } | null;
  throw new CandlesUnavailable(res.status, body?.reasonCode ?? null);
}

/** Candles for a listed market. Disabled for markets Hyperliquid doesn't list, which keep the oracle line alone. */
export function useCandles(symbol: string, resolution: CandleResolution): UseQueryResult<CandlesResponse> {
  const supported = candleCoinFor(symbol) !== null;
  return useQuery({
    queryKey: ["candles", symbol, resolution],
    queryFn: ({ signal }) => fetchCandles(symbol, resolution, signal),
    enabled: supported,
    refetchInterval: REFETCH_MS[resolution],
    retry: (count, err) => count < 2 && !(err instanceof CandlesUnavailable && err.status < 500),
    staleTime: REFETCH_MS[resolution] / 2,
    // Switching candle size keeps the last candles on screen until the new ones arrive, instead of blanking the chart.
    placeholderData: keepPreviousData,
  });
}
