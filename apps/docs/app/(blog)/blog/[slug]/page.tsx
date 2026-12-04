import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthorAvatar } from "@/components/blog/author-avatar";
import styles from "@/components/blog/blog.module.css";
import { coverSrc, PostCard } from "@/components/blog/post-card";
import { ShareLinks } from "@/components/blog/share-links";
import { DocToc } from "@/components/doc-toc";
import { blogHref, formatPostDate, getPost, getPosts } from "@/lib/blog";
import { APP_URL } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return getPosts().map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const post = getPost((await params).slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    authors: post.authors.map((a) => ({ name: a.name })),
    alternates: { canonical: post.url },
    openGraph: { type: "article", title: post.title, description: post.description, url: post.url, publishedTime: post.date, authors: post.authors.map((a) => a.name), images: [{ url: coverSrc(post), width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: post.title, description: post.description, images: [coverSrc(post)] },
  };
}

export default async function PostRoute({ params }: PageProps<"/blog/[slug]">) {
  const post = getPost((await params).slug);
  if (!post) notFound();
  const more = getPosts().filter((p) => p.slug !== post.slug).slice(0, 3);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    url: post.url,
    image: coverSrc(post),
    author: post.authors.map((a) => ({ "@type": "Person", name: a.name, jobTitle: a.role })),
    publisher: { "@type": "Organization", name: "Rooq", url: APP_URL },
    isPartOf: { "@type": "Blog", name: "Rooq Blog", url: blogHref() },
  };
  return (
    <article className={styles.post}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <header className={styles.postHead}>
        <a className={styles.back} href={blogHref()}>
          <svg aria-hidden="true" fill="none" height="16" viewBox="0 0 24 24" width="16">
            <path d="M19 12H5m6-6-6 6 6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" />
          </svg>
          All posts
        </a>
        <p className={styles.postMeta}>
          <span className={styles.accent}>{post.category}</span>
          <span aria-hidden="true">/</span>
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
        </p>
        <h1 className={styles.postTitle}>{post.title}</h1>
        <p className={styles.postDek}>{post.description}</p>
        <p className={styles.readTime}>{`${post.readMinutes} min read`}</p>
      </header>
      <div className={styles.postBody}>
        <aside className={styles.postAside}>
          <ul className={styles.authors}>
            {post.authors.map((a) => (
              <li key={a.id}>
                <AuthorAvatar author={a} size={44} />
                <span>
                  <strong>{a.name}</strong>
                  <span>{a.role}</span>
                </span>
              </li>
            ))}
          </ul>
          <ShareLinks title={post.title} url={post.url} />
        </aside>
        <div className={styles.postMain}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the cover is a generated route, not a static asset */}
          <img alt="" className={styles.postCover} height={630} src={coverSrc(post)} width={1200} />
          <div className={`prose ${styles.postProse}`} dangerouslySetInnerHTML={{ __html: post.html }} />
        </div>
        {post.headings.length > 0 ? <DocToc headings={post.headings.filter((h) => h.depth === 2)} /> : <span />}
      </div>
      {more.length > 0 ? (
        <section aria-labelledby="more" className={styles.more}>
          <h2 id="more">Keep reading</h2>
          <div className={styles.grid}>
            {more.map((p) => (
              <PostCard key={p.slug} post={p} />
            ))}
          </div>
        </section>
      ) : null}
    </article>
  );
}
