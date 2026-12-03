import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_CONTENT_TYPE = "image/png";

const OG_DIR = join(process.cwd(), "lib", "og");

async function cardAssets() {
  const font = (file: string) => readFile(join(OG_DIR, "fonts", file));
  const [regular, semibold, mono, logo] = await Promise.all([
    font("instrument-sans-400.ttf"),
    font("instrument-sans-600.ttf"),
    font("ibm-plex-mono-500.ttf"),
    readFile(join(OG_DIR, "rooq-horizontal-reversed.svg")),
  ]);
  return {
    logoSrc: `data:image/svg+xml;base64,${logo.toString("base64")}`,
    fonts: [
      { name: "Instrument Sans", data: regular, weight: 400 as const, style: "normal" as const },
      { name: "Instrument Sans", data: semibold, weight: 600 as const, style: "normal" as const },
      { name: "Plex Mono", data: mono, weight: 500 as const, style: "normal" as const },
    ],
  };
}

const GLOW = "radial-gradient(ellipse at 52% 52%, rgba(201, 118, 52, 0.85), rgba(110, 50, 20, 0.45) 38%, rgba(12, 15, 16, 0) 72%)";

/** The docs share card: section label, page title and description on the copper glow, with "Docs" beside the logo. */
export async function renderDocCard(page: { section: string; title: string; description: string }): Promise<ImageResponse> {
  const { logoSrc, fonts } = await cardAssets();
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 80px", background: "#0c0f10", backgroundImage: GLOW, color: "#f6f8f8", fontFamily: "Instrument Sans" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
          <img src={logoSrc} height={40} alt="" style={{ height: 40 }} />
          <div style={{ width: 1, height: 30, background: "rgba(246, 248, 248, 0.35)" }} />
          <div style={{ fontSize: 28, color: "rgba(246, 248, 248, 0.8)" }}>Docs</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 26, fontWeight: 600, color: "#f2b27e", marginBottom: 10 }}>{page.section}</div>
          <div style={{ fontSize: page.title.length > 28 ? 64 : 80, fontWeight: 400, lineHeight: 1.05, letterSpacing: -2 }}>{page.title}</div>
        </div>
        <div style={{ fontSize: 30, lineHeight: 1.4, color: "rgba(246, 248, 248, 0.82)", width: 900 }}>{page.description}</div>
      </div>
    ),
    { ...OG_SIZE, fonts },
  );
}

/**
 * A blog post's share card, also its cover on the blog: category and title on the glow, author, date and read time along
 * the bottom.
 */
export async function renderBlogCard(post: { category: string; title: string; author: string; date?: string; readMinutes?: number }): Promise<ImageResponse> {
  const { logoSrc, fonts } = await cardAssets();
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 80px", background: "#0c0f10", backgroundImage: GLOW, color: "#f6f8f8", fontFamily: "Instrument Sans" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
          <img src={logoSrc} height={40} alt="" style={{ height: 40 }} />
          <div style={{ width: 1, height: 30, background: "rgba(246, 248, 248, 0.35)" }} />
          <div style={{ fontSize: 28, color: "rgba(246, 248, 248, 0.8)" }}>Blog</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 26, fontWeight: 600, color: "#f2b27e", marginBottom: 14 }}>{post.category}</div>
          <div style={{ fontSize: post.title.length > 48 ? 56 : 68, fontWeight: 400, lineHeight: 1.06, letterSpacing: -1.8, width: 1000 }}>{post.title}</div>
        </div>
        <div style={{ display: "flex", gap: 28, fontFamily: "Plex Mono", fontSize: 22, color: "rgba(246, 248, 248, 0.72)" }}>
          <span>{post.author}</span>
          {post.date ? <span>{post.date}</span> : null}
          {post.readMinutes ? <span>{`${post.readMinutes} min read`}</span> : null}
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts },
  );
}
