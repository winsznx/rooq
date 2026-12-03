import { LogoGrid, OG_CONTENT_TYPE, OG_SIZE, buildMarkets, marketLogos, renderOgCard } from "@/lib/og/card";
import { CRYPTO_NETWORK } from "@/lib/network";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Rooq private markets";

export default async function Image() {
  const markets = buildMarkets();
  const logos = await marketLogos(markets.map((m) => m.key));
  return renderOgCard({
    eyebrow: "Markets",
    title: `${markets.length} private markets`,
    subtitle: CRYPTO_NETWORK ? "Priced from Hyperliquid's oracle. Long or short, privately." : "Stock Tokens and crypto perps. Long, short or swap, privately.",
    visual: <LogoGrid logos={logos} />,
  });
}
