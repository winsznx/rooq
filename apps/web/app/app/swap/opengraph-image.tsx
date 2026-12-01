import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Swap privately";

export default function Image() {
  return renderOgCard({ eyebrow: "Swap", title: "Swap privately", subtitle: "Private spot trades with a minimum you set and a refund if nothing fills." });
}
