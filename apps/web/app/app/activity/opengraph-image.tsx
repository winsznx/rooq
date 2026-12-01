import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Your private history";

export default function Image() {
  return renderOgCard({ eyebrow: "Activity", title: "Your private history", subtitle: "Every action you take, with receipts you can choose to share." });
}
