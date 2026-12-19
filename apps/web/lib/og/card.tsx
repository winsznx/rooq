import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { ReactNode } from "react";
import { CRYPTO_PERPS, MACRO_PERPS, PRIVATE_MARKET_BY_KEY, STOCK_PERPS } from "@/lib/private/markets";
import { NETWORK_ID } from "@/lib/network";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_CONTENT_TYPE = "image/png";

/** Stock Token names CRYPTO_PERPS and STOCK_PERPS don't have. */
const STOCK_NAMES: Readonly<Record<string, string>> = { AMZN: "Amazon", PLTR: "Palantir", AMD: "AMD" };

const INK = "#f6f8f8";
const MUTED = "rgba(246, 248, 248, 0.68)";
const COPPER = "#f2b27e";
const MINT = "#7fe0b0";
const BNB_GOLD = "#f0b90b";
const BASE_BLUE = "#0000ff";
const GROUND = "#0c0f10";

/**
 * The look follows the build: Robinhood Chain cards glow copper, Elysium cards add a Hyperliquid mint glow, BNB Chain cards
 * a BNB gold glow, Base cards a Base blue glow, each with its badge, so a link shows which network it opens before anyone clicks it.
 */
const THEMES: Readonly<Record<typeof NETWORK_ID, { readonly label: string; readonly dot: string; readonly glow: string }>> = {
  robinhood: { label: "Robinhood Chain testnet", dot: COPPER, glow: "radial-gradient(circle at 78% 22%, rgba(201, 106, 46, 0.62), rgba(12, 15, 16, 0) 52%), radial-gradient(circle at 10% 110%, rgba(122, 58, 20, 0.5), rgba(12, 15, 16, 0) 50%)" },
  elysium: { label: "Elysium testnet", dot: MINT, glow: "radial-gradient(circle at 82% 18%, rgba(127, 224, 176, 0.34), rgba(12, 15, 16, 0) 46%), radial-gradient(circle at 18% 105%, rgba(201, 106, 46, 0.55), rgba(12, 15, 16, 0) 55%)" },
  bnb: { label: "BNB Chain testnet", dot: BNB_GOLD, glow: "radial-gradient(circle at 82% 18%, rgba(240, 185, 11, 0.32), rgba(12, 15, 16, 0) 46%), radial-gradient(circle at 18% 105%, rgba(201, 106, 46, 0.5), rgba(12, 15, 16, 0) 55%)" },
  base: { label: "Base Sepolia", dot: BASE_BLUE, glow: "radial-gradient(circle at 82% 18%, rgba(0, 0, 255, 0.34), rgba(12, 15, 16, 0) 46%), radial-gradient(circle at 18% 105%, rgba(201, 106, 46, 0.5), rgba(12, 15, 16, 0) 55%)" },
};
const NETWORK = THEMES[NETWORK_ID];

export interface MarketTile {
  readonly key: string;
  readonly name: string;
}

/** Markets this build lists, in market-id order, with a display name and a logo on disk. */
export function buildMarkets(): MarketTile[] {
  return [...PRIVATE_MARKET_BY_KEY.entries()]
    .sort((a, b) => Number(a[1] - b[1]))
    .map(([key]) => ({ key, name: CRYPTO_PERPS[key]?.name ?? STOCK_PERPS[key]?.name ?? MACRO_PERPS[key]?.name ?? STOCK_NAMES[key] ?? key }));
}

async function dataUri(path: string, type: string): Promise<string> {
  return `data:${type};base64,${(await readFile(path)).toString("base64")}`;
}

/** Logo for a market symbol, or null when the build ships none. */
export async function marketLogo(key: string): Promise<string | null> {
  try {
    return await dataUri(join(process.cwd(), "public", "logos", `${key.toLowerCase()}.png`), "image/png");
  } catch {
    return null;
  }
}

export async function marketLogos(keys: readonly string[]): Promise<{ key: string; src: string }[]> {
  const loaded = await Promise.all(keys.map(async (key) => ({ key, src: await marketLogo(key) })));
  return loaded.filter((l): l is { key: string; src: string } => l.src !== null);
}

export interface OgCard {
  /** Short label above the title: the page's section. */
  readonly eyebrow: string;
  readonly title: string;
  readonly subtitle?: string;
  /** Right-hand panel; the text takes the full width without one. */
  readonly visual?: ReactNode;
}

export async function renderOgCard(card: OgCard): Promise<ImageResponse> {
  const font = (file: string) => readFile(join(process.cwd(), "lib", "og", "fonts", file));
  const [regular, semibold, mono, logo] = await Promise.all([
    font("instrument-sans-400.ttf"),
    font("instrument-sans-600.ttf"),
    font("ibm-plex-mono-500.ttf"),
    dataUri(join(process.cwd(), "public", "brand", "logos", "horizontal-reversed.svg"), "image/svg+xml"),
  ]);
  const textWidth = card.visual ? 640 : 1000;
  const titleSize = card.title.length > 34 ? 60 : 72;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "56px 64px", background: GROUND, backgroundImage: NETWORK.glow, color: INK, fontFamily: "Instrument Sans" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
          <img src={logo} height={40} alt="" style={{ height: 40 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 18px", borderRadius: 999, background: "rgba(246, 248, 248, 0.07)", border: "1px solid rgba(246, 248, 248, 0.12)", fontFamily: "Plex Mono", fontSize: 20 }}>
            <div style={{ width: 12, height: 12, borderRadius: 6, background: NETWORK.dot }} />
            {NETWORK.label}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 40 }}>
          <div style={{ display: "flex", flexDirection: "column", width: textWidth }}>
            <div style={{ fontFamily: "Plex Mono", fontSize: 22, letterSpacing: 2, color: COPPER, marginBottom: 18 }}>{card.eyebrow.toUpperCase()}</div>
            <div style={{ fontSize: titleSize, fontWeight: 600, lineHeight: 1.04, letterSpacing: -2 }}>{card.title}</div>
            {card.subtitle ? <div style={{ marginTop: 22, fontSize: 28, lineHeight: 1.35, color: MUTED }}>{card.subtitle}</div> : null}
          </div>
          {card.visual ?? null}
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: "Instrument Sans", data: regular, weight: 400, style: "normal" },
        { name: "Instrument Sans", data: semibold, weight: 600, style: "normal" },
        { name: "Plex Mono", data: mono, weight: 500, style: "normal" },
      ],
    },
  );
}

/** A grid of market logos with their tickers, for the home and markets cards. */
export function LogoGrid({ logos }: { logos: readonly { key: string; src: string }[] }) {
  const shown = logos.slice(0, 12);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", width: 420, gap: 14, justifyContent: "flex-end" }}>
      {shown.map((l) => (
        <div key={l.key} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, width: 90, padding: "14px 0", borderRadius: 18, background: "rgba(16, 19, 21, 0.85)", border: "1px solid rgba(246, 248, 248, 0.1)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
          <img src={l.src} width={44} height={44} alt="" style={{ borderRadius: 22 }} />
          <div style={{ fontFamily: "Plex Mono", fontSize: 16, color: INK }}>{l.key}</div>
        </div>
      ))}
    </div>
  );
}

/** One market: its logo and a position card whose numbers are dotted out, the point of the product. */
export function MarketPanel({ market, logo }: { market: MarketTile; logo: string | null }) {
  const row = (label: string) => (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderTop: "1px solid rgba(246, 248, 248, 0.08)", fontFamily: "Plex Mono", fontSize: 22 }}>
      <span style={{ color: "rgba(246, 248, 248, 0.5)" }}>{label}</span>
      <span style={{ color: COPPER, letterSpacing: 4 }}>••••••</span>
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 420, padding: "24px 28px", borderRadius: 24, background: "rgba(16, 19, 21, 0.92)", border: "2px solid rgba(242, 178, 126, 0.55)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 12 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
        {logo ? <img src={logo} width={64} height={64} alt="" style={{ borderRadius: 32 }} /> : null}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 34, fontWeight: 600 }}>{market.key}</div>
          <div style={{ fontSize: 20, color: MUTED }}>{`${market.name}, private perp`}</div>
        </div>
      </div>
      {row("Size")}
      {row("Entry")}
      {row("Liquidation")}
    </div>
  );
}
