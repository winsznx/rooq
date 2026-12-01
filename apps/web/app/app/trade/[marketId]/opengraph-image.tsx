import { MarketPanel, OG_CONTENT_TYPE, OG_SIZE, buildMarkets, marketLogo, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Trade privately on Rooq";

/** One card per listed market, rendered at build time. */
export function generateStaticParams(): { marketId: string }[] {
  return buildMarkets().map((m) => ({ marketId: m.key }));
}

export default async function Image({ params }: { params: Promise<{ marketId: string }> }) {
  const key = decodeURIComponent((await params).marketId).toUpperCase();
  const market = buildMarkets().find((m) => m.key === key) ?? { key, name: key };
  return renderOgCard({
    eyebrow: "Trade",
    title: `Trade ${market.key} privately`,
    subtitle: `Long or short ${market.name}, with size, entry and liquidation price off the chain.`,
    visual: <MarketPanel market={market} logo={await marketLogo(market.key)} />,
  });
}
