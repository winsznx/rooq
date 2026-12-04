import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BlogIndex } from "@/components/blog/blog-index";
import { BLOG_CATEGORIES, blogHref, categoryFromSlug, categorySlug, getPosts } from "@/lib/blog";

export const dynamicParams = false;

export function generateStaticParams(): { category: string }[] {
  return BLOG_CATEGORIES.map((c) => ({ category: categorySlug(c) }));
}

export async function generateMetadata({ params }: PageProps<"/blog/category/[category]">): Promise<Metadata> {
  const category = categoryFromSlug((await params).category);
  if (!category) return {};
  const url = blogHref(`/category/${categorySlug(category)}`);
  const title = `${category} posts`;
  const description = `${category} posts from the Rooq blog: how Rooq is built, what we ship and why.`;
  const images = [{ url: blogHref("/cover.png"), width: 1200, height: 630 }];
  return {
    title: `${title} | Blog`,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title: `${title} | Rooq Blog`, description, url, images },
    twitter: { card: "summary_large_image", title: `${title} | Rooq Blog`, description, images: [blogHref("/cover.png")] },
  };
}

export default async function CategoryRoute({ params }: PageProps<"/blog/category/[category]">) {
  const category = categoryFromSlug((await params).category);
  if (!category) notFound();
  return <BlogIndex active={category} posts={getPosts()} />;
}
