import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseDoc, type DocHeading } from "./markdown";
import { APP_URL, BLOG_URL, DOCS_URL, SUPPORT_EMAIL } from "./site";

/** Fixed so the index tabs never show an empty or misspelled category. A post naming another one fails the build. */
export const BLOG_CATEGORIES = ["Announcements", "Engineering", "Security", "Markets"] as const;
export type BlogCategory = (typeof BLOG_CATEGORIES)[number];

export interface BlogAuthor {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** A file under public/, or null to show initials. */
  readonly avatar: string | null;
}

const AUTHORS: Readonly<Record<string, Omit<BlogAuthor, "id" | "avatar"> & { readonly avatarFile: string }>> = {
  tim: { name: "Tim", role: "Founder, Rooq", avatarFile: "blog/authors/tim.jpg" },
};

/** A link into the blog. Absolute, because the blog has its own host in production and the docs links stay on theirs. */
export function blogHref(path = ""): string {
  return `${BLOG_URL}${path}`;
}

export interface BlogPost {
  readonly slug: string;
  /** The post's absolute URL. */
  readonly url: string;
  readonly title: string;
  readonly description: string;
  /** YYYY-MM-DD, read as a UTC date. */
  readonly date: string;
  readonly category: BlogCategory;
  readonly authors: readonly BlogAuthor[];
  readonly featured: boolean;
  readonly readMinutes: number;
  readonly html: string;
  readonly headings: readonly DocHeading[];
  readonly markdown: string;
}

const BLOG_DIR = path.join(process.cwd(), "content", "blog");
const PUBLIC_DIR = path.join(process.cwd(), "public");
const VALUES: Readonly<Record<string, string>> = { app_url: APP_URL, docs_url: DOCS_URL, support_email: SUPPORT_EMAIL };
const WORDS_PER_MINUTE = 230;

export function categorySlug(category: BlogCategory): string {
  return category.toLowerCase();
}

export function categoryFromSlug(slug: string): BlogCategory | undefined {
  return BLOG_CATEGORIES.find((c) => categorySlug(c) === slug);
}

function author(id: string, file: string): BlogAuthor {
  const entry = AUTHORS[id];
  if (!entry) throw new Error(`${file}: unknown author "${id}"`);
  return { id, name: entry.name, role: entry.role, avatar: existsSync(path.join(PUBLIC_DIR, entry.avatarFile)) ? `/${entry.avatarFile}` : null };
}

/** The header between two `---` lines: one `key: value` per line. Every key below is required except `featured`. */
function frontmatter(source: string, file: string): { fields: Record<string, string>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!match) throw new Error(`${file}: missing the --- header`);
  const fields: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const at = line.indexOf(":");
    if (at <= 0) throw new Error(`${file}: header line "${line}" isn't "key: value"`);
    fields[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { fields, body: source.slice(match[0].length) };
}

function load(file: string): BlogPost {
  const slug = file.replace(/\.md$/, "");
  const source = readFileSync(path.join(BLOG_DIR, file), "utf8").replace(/\{\{(\w+)\}\}/g, (m, key: string) => VALUES[key] ?? m);
  const { fields, body } = frontmatter(source, file);
  const required = (key: string): string => fields[key] || (() => { throw new Error(`${file}: "${key}" is required`); })();
  const date = required("date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${file}: date must be YYYY-MM-DD`);
  const category = BLOG_CATEGORIES.find((c) => c === required("category"));
  if (!category) throw new Error(`${file}: category must be one of ${BLOG_CATEGORIES.join(", ")}`);
  // Root-relative links in a post mean docs pages; on the blog's own host they'd resolve to the blog.
  const { html, headings } = parseDoc(body.replace(/\]\(\//g, `](${DOCS_URL}/`));
  const words = body.split(/\s+/).filter(Boolean).length;
  return {
    slug,
    url: blogHref(`/${slug}`),
    title: required("title"),
    description: required("description"),
    date,
    category,
    authors: required("authors").split(",").map((id) => author(id.trim(), file)),
    featured: fields.featured === "true",
    readMinutes: Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)),
    html,
    headings,
    markdown: body,
  };
}

let cache: readonly BlogPost[] | null = null;

/** Newest first. Read once per process in production, on every call in `next dev` so edits show up. */
export function getPosts(): readonly BlogPost[] {
  if (cache && process.env.NODE_ENV === "production") return cache;
  const files = existsSync(BLOG_DIR) ? readdirSync(BLOG_DIR).filter((f) => f.endsWith(".md")) : [];
  const posts = files.map(load).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  cache = posts;
  return posts;
}

export function getPost(slug: string): BlogPost | undefined {
  return getPosts().find((p) => p.slug === slug);
}

/** The post the index leads with: the newest one marked featured, or the newest post. */
export function featuredPost(posts: readonly BlogPost[]): BlogPost | undefined {
  return posts.find((p) => p.featured) ?? posts[0];
}

export function formatPostDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
