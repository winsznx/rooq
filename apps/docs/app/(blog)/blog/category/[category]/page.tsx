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
  return category ? { title: `${category} | Blog`, alternates: { canonical: blogHref(`/category/${categorySlug(category)}`) } } : {};
}

export default async function CategoryRoute({ params }: PageProps<"/blog/category/[category]">) {
  const category = categoryFromSlug((await params).category);
  if (!category) notFound();
  return <BlogIndex active={category} posts={getPosts()} />;
}
