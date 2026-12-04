import Image from "next/image";
import type { BlogAuthor } from "@/lib/blog";
import styles from "./blog.module.css";

export function AuthorAvatar({ author, size }: { author: BlogAuthor; size: number }) {
  if (author.avatar) return <Image alt="" className={styles.avatar} height={size} src={author.avatar} width={size} />;
  return (
    <span aria-hidden="true" className={`${styles.avatar} ${styles.avatarInitial}`} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {author.name.slice(0, 1)}
    </span>
  );
}
