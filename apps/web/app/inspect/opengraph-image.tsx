import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Check any trade against the chain";

export default function Image() {
  return renderOgCard({ eyebrow: "Inspect", title: "Check any trade against the chain", subtitle: "Paste a transaction or a receipt and see exactly what was made public." });
}
