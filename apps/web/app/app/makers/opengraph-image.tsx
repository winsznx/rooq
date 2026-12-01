import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Be the other side, privately";

export default function Image() {
  return renderOgCard({ eyebrow: "Maker desk", title: "Be the other side, privately", subtitle: "Back private perps from your private balance and set the spreads you commit to." });
}
