import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Rooq documentation";

export default function Image() {
  return renderOgCard({ eyebrow: "Docs", title: "Rooq documentation", subtitle: "From your first deposit to closing a position." });
}
