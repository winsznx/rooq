import { LogoGrid, OG_CONTENT_TYPE, OG_SIZE, buildMarkets, marketLogos, renderOgCard } from "@/lib/og/card";
import { CRYPTO_NETWORK } from "@/lib/network";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = CRYPTO_NETWORK ? `Rooq on ${CRYPTO_NETWORK.name}: private perps on Hyperliquid prices` : "Rooq: private markets on Robinhood Chain";

export default async function Image() {
  const markets = buildMarkets();
  const logos = await marketLogos(markets.map((m) => m.key));
  return renderOgCard(
    CRYPTO_NETWORK
      ? { eyebrow: `Rooq on ${CRYPTO_NETWORK.name}`, title: "Private perps on Hyperliquid prices", subtitle: `${markets.length} markets. Size, margin and liquidation price never reach the chain.`, visual: <LogoGrid logos={logos} /> }
      : { eyebrow: "Rooq", title: "Private markets on Robinhood Chain", subtitle: "Stock Tokens, BTC and ETH. Your position never reaches the chain.", visual: <LogoGrid logos={logos} /> },
  );
}
