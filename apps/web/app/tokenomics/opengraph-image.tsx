import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "$ROOQ tokenomics";

export default function Image() {
  return renderOgCard({ eyebrow: "$ROOQ", title: "$ROOQ tokenomics", subtitle: "Where the money goes, and burns in numbered rounds with receipts." });
}
