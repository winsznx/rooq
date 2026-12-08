import { blogHref, getPosts } from "@/lib/blog";

export const dynamic = "force-static";

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function GET(): Response {
  const items = getPosts()
    .map((p) => `<item><title>${escape(p.title)}</title><link>${p.url}</link><guid isPermaLink="true">${p.url}</guid><pubDate>${new Date(`${p.date}T00:00:00Z`).toUTCString()}</pubDate><category>${escape(p.category)}</category><description>${escape(p.description)}</description></item>`)
    .join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Rooq Blog</title><link>${blogHref()}</link><atom:link href="${blogHref("/rss.xml")}" rel="self" type="application/rss+xml"/><description>How Rooq is built, what we ship and why.</description><language>en</language>${items}</channel></rss>`;
  return new Response(xml, { headers: { "content-type": "application/rss+xml; charset=utf-8" } });
}
