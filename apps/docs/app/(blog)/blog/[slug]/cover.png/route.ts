import { formatPostDate, getPost, getPosts } from "@/lib/blog";
import { renderBlogCard } from "@/lib/og/card";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return getPosts().map((p) => ({ slug: p.slug }));
}

/** Each post's cover and share image at a stable URL (a metadata image route gets a hashed one). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const post = getPost((await params).slug);
  if (!post) return new Response("Not found", { status: 404 });
  return renderBlogCard({ category: post.category, title: post.title, author: post.authors.map((a) => a.name).join(", "), date: formatPostDate(post.date), readMinutes: post.readMinutes });
}
