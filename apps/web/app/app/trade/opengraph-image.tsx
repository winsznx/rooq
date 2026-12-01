import { MarketPanel, OG_CONTENT_TYPE, OG_SIZE, buildMarkets, marketLogo, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Trade privately on Rooq";

export default async function Image() {
  const first = buildMarkets()[0];
  return renderOgCard({
    eyebrow: "Trade",
    title: "Go long or short, privately",
    subtitle: "Your browser proves the trade. The chain never sees the numbers.",
    visual: first ? <MarketPanel market={first} logo={await marketLogo(first.key)} /> : undefined,
  });
}
