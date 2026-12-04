import { BLOG_CATEGORIES, blogHref, categorySlug, featuredPost, formatPostDate, type BlogCategory, type BlogPost } from "@/lib/blog";
import { AuthorAvatar } from "./author-avatar";
import styles from "./blog.module.css";
import { coverSrc, PostCard } from "./post-card";

function Featured({ post }: { post: BlogPost }) {
  const lead = post.authors[0];
  return (
    <a className={styles.featured} href={post.url}>
      <span className={styles.featuredText}>
        <span className={styles.featuredMeta}>
          <time dateTime={post.date}>{formatPostDate(post.date)}</time>
          <span aria-hidden="true">/</span>
          <span>{`${post.readMinutes} min read`}</span>
        </span>
        <span className={styles.featuredTitle}>{post.title}</span>
        <span className={styles.featuredExcerpt}>{post.description}</span>
        {lead ? (
          <span className={styles.byline}>
            <AuthorAvatar author={lead} size={40} />
            <span>
              <strong>{lead.name}</strong>
              <span>{lead.role}</span>
            </span>
          </span>
        ) : null}
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element -- the cover is a generated route, not a static asset */}
      <img alt="" className={styles.featuredCover} height={630} src={coverSrc(post)} width={1200} />
    </a>
  );
}

/** The index and every category page: the lead post on the full list, tabs, then the grid. */
export function BlogIndex({ posts, active }: { posts: readonly BlogPost[]; active: BlogCategory | null }) {
  const lead = active ? undefined : featuredPost(posts);
  const shown = (active ? posts.filter((p) => p.category === active) : posts).filter((p) => p !== lead);
  const categories = BLOG_CATEGORIES.filter((c) => posts.some((p) => p.category === c));
  return (
    <div className={styles.index}>
      <header className={styles.indexHead}>
        <h1>Blog</h1>
        <p>How Rooq is built, what we ship and why. Long-form notes from the team.</p>
      </header>
      {lead ? <Featured post={lead} /> : null}
      <nav aria-label="Categories" className={styles.tabs}>
        <a aria-current={active === null ? "page" : undefined} href={blogHref()}>
          All posts
        </a>
        {categories.map((c) => (
          <a aria-current={active === c ? "page" : undefined} href={blogHref(`/category/${categorySlug(c)}`)} key={c}>
            {c}
          </a>
        ))}
      </nav>
      {shown.length > 0 ? (
        <div className={styles.grid}>
          {shown.map((post) => (
            <PostCard key={post.slug} post={post} />
          ))}
        </div>
      ) : posts.length === 0 ? (
        <p className={styles.empty}>The first post is on its way.</p>
      ) : null}
    </div>
  );
}
