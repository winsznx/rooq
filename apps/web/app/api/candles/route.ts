import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { RESOLUTION_CACHE_SECONDS, RESOLUTION_LOOKBACK_SECONDS, candleCoinFor, isCandleResolution, parseHyperliquidCandles, type CandlesResponse } from "@/lib/candles/candles";

const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
const UPSTREAM_TIMEOUT_MS = 8_000;

function error(status: number, reasonCode: string, message: string): NextResponse {
  return NextResponse.json({ reasonCode, message }, { status, headers: { "cache-control": "no-store" } });
}

/**
 * GET /api/candles?symbol=BTC&resolution=15m. Proxies Hyperliquid's public candle snapshot so responses are cached at
 * the edge and the browser makes one request per view. Only listed symbols and resolutions are accepted; the time
 * window is chosen here, not by the caller.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const symbol = request.nextUrl.searchParams.get("symbol") ?? "";
  const resolution = request.nextUrl.searchParams.get("resolution");
  const coin = candleCoinFor(symbol);
  if (!coin) return error(400, "UNKNOWN_SYMBOL", "No candles for this market.");
  if (!isCandleResolution(resolution)) return error(400, "BAD_RESOLUTION", "Unsupported candle size.");

  const endTime = Date.now();
  const startTime = endTime - RESOLUTION_LOOKBACK_SECONDS[resolution] * 1000;
  let body: unknown;
  try {
    const res = await fetch(HYPERLIQUID_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: resolution, startTime, endTime } }),
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn("candles_upstream_failed", { status: res.status, coin, resolution });
      return error(502, "UPSTREAM_FAILED", "Candles are briefly unavailable.");
    }
    body = await res.json();
  } catch (cause) {
    console.warn("candles_upstream_unreachable", { coin, resolution, name: cause instanceof Error ? cause.name : "unknown" });
    return error(502, "UPSTREAM_FAILED", "Candles are briefly unavailable.");
  }

  let candles;
  try {
    candles = parseHyperliquidCandles(body);
  } catch (cause) {
    console.warn("candles_bad_body", { coin, resolution, message: cause instanceof Error ? cause.message : "unknown" });
    return error(502, "UPSTREAM_FAILED", "Candles are briefly unavailable.");
  }

  const payload: CandlesResponse = { symbol, resolution, candles };
  const maxAge = RESOLUTION_CACHE_SECONDS[resolution];
  return NextResponse.json(payload, { headers: { "cache-control": `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 3}` } });
}
