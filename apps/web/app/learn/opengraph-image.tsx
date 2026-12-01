import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Margin, leverage, funding and liquidation";

export default function Image() {
  return renderOgCard({ eyebrow: "Learn", title: "Margin, leverage, funding and liquidation", subtitle: "The basics of trading perps, in plain words." });
}
