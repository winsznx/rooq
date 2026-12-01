import { DOC_PAGES, INTRODUCTION_SLUG } from "@/lib/manifest";
import { OG_CONTENT_TYPE, OG_SIZE, renderDocCard } from "@/lib/og/card";

export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;
export const alt = "Rooq Docs";
export const dynamicParams = false;

/** One card per docs page, rendered at build time from the manifest, so a new page never ships without one. */
export function generateStaticParams(): { slug: string }[] {
  return DOC_PAGES.filter((page) => page.slug !== INTRODUCTION_SLUG).map((page) => ({ slug: page.slug }));
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = DOC_PAGES.find((entry) => entry.slug === slug);
  return renderDocCard(page ?? { section: "Docs", title: "Rooq Docs", description: "How Rooq works and how to use it." });
}
