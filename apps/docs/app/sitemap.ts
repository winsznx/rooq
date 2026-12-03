import type { MetadataRoute } from "next";
import { blogHref, getPosts } from "@/lib/blog";
import { DOC_PAGES } from "@/lib/manifest";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...DOC_PAGES.map((page) => ({ url: page.url })),
    { url: blogHref() },
    ...getPosts().map((post) => ({ url: post.url, lastModified: post.date })),
  ];
}
