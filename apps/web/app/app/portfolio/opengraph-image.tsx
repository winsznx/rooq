import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "A portfolio only you can read";

export default function Image() {
  return renderOgCard({ eyebrow: "Portfolio", title: "A portfolio only you can read", subtitle: "Balances and positions, decrypted on your device from chain data." });
}
