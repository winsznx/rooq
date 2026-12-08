import { formatPostDate, type BlogPost } from "@/lib/blog";
import styles from "./blog.module.css";

/** The generated share card doubles as the cover, so every post has one without a designer in the loop. */
export function coverSrc(post: BlogPost): string {
  return `${post.url}/cover.png`;
}

export function PostCard({ post }: { post: BlogPost }) {
  return (
    <a className={styles.card} href={post.url}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the cover is a generated route, not a static asset */}
      <img alt="" className={styles.cardCover} height={630} loading="lazy" src={coverSrc(post)} width={1200} />
      <span className={styles.cardMeta}>
        <span className={styles.pill}>{post.category}</span>
        <time dateTime={post.date}>{formatPostDate(post.date)}</time>
      </span>
      <span className={styles.cardTitle}>{post.title}</span>
      <span className={styles.cardExcerpt}>{post.description}</span>
    </a>
  );
}
