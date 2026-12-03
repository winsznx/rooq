import type { Metadata } from "next";
import { BlogIndex } from "@/components/blog/blog-index";
import { blogHref, getPosts } from "@/lib/blog";

const description = "How Rooq is built, what we ship and why. Long-form notes from the team.";

export const metadata: Metadata = {
  title: "Blog",
  description,
  alternates: { canonical: blogHref(), types: { "application/rss+xml": blogHref("/rss.xml") } },
  openGraph: { type: "website", title: "Rooq Blog", description, url: blogHref(), images: [{ url: blogHref("/cover.png"), width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title: "Rooq Blog", description, images: [blogHref("/cover.png")] },
};

export default function BlogRoute() {
  return <BlogIndex active={null} posts={getPosts()} />;
}
