import { DOC_PAGES, INTRODUCTION_SLUG } from "@/lib/manifest";
import { OG_CONTENT_TYPE, OG_SIZE, renderDocCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "What is Rooq, Rooq Docs";

export default async function Image() {
  const intro = DOC_PAGES.find((page) => page.slug === INTRODUCTION_SLUG);
  return renderDocCard(intro ?? { section: "Start here", title: "What is Rooq", description: "How Rooq works and how to use it." });
}
