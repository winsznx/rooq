import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "System status";

export default function Image() {
  return renderOgCard({ eyebrow: "Status", title: "System status", subtitle: "Contracts, price feeds and private services, checked live." });
}
