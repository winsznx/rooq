import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Trade on chain. Keep your position to yourself.";

export default function Image() {
  return renderOgCard({ eyebrow: "App", title: "Trade on chain. Keep your position to yourself.", subtitle: "Open your private account with one signature. Trade without publishing your position." });
}
