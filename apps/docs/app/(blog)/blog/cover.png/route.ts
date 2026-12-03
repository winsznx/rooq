import { renderBlogCard } from "@/lib/og/card";

export const dynamic = "force-static";

/** The blog's own share card, for the index and category pages. */
export function GET(): Promise<Response> {
  return renderBlogCard({ category: "Rooq Blog", title: "How Rooq is built, what we ship and why", author: "blog.rooq.trade" });
}
