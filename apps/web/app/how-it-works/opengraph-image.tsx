import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Private notes and zero-knowledge proofs";

export default function Image() {
  return renderOgCard({ eyebrow: "How it works", title: "Private notes and zero-knowledge proofs", subtitle: "What stays private, what doesn't, and how the chain checks every trade." });
}
