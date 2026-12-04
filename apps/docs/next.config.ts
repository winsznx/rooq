import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";
// Same defaults as packages/config/src/sites.ts, which this config can't import.
const SITE_DOMAIN = process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "rooq.trade";
const DOCS_URL = (process.env.NEXT_PUBLIC_DOCS_URL ?? (isProduction ? `https://docs.${SITE_DOMAIN}` : "http://localhost:3300")).replace(/\/+$/, "");
const BLOG_URL = (process.env.NEXT_PUBLIC_BLOG_URL ?? (isProduction ? `https://blog.${SITE_DOMAIN}` : `${DOCS_URL}/blog`)).replace(/\/+$/, "");
const DOCS_HOST = new URL(DOCS_URL).hostname;
/** Set when the blog has its own host: its paths are served from /blog here, and /blog on the docs host moves there. */
const BLOG_HOST = new URL(BLOG_URL).hostname !== DOCS_HOST ? new URL(BLOG_URL).hostname : null;

/** The cookieless pageview beacon in components/analytics/beacon.tsx posts here. */
const PV_URL = process.env.NEXT_PUBLIC_PV_URL ?? (process.env.NODE_ENV === "production" ? "https://api.rooq.trade/v1/pv" : "http://127.0.0.1:8718/v1/pv");

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${new URL(PV_URL).origin}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  poweredByHeader: false,
  typedRoutes: false,
  transpilePackages: ["@rooq/config", "@rooq/private-sdk", "@rooq/ui"],
  async rewrites() {
    const blogHost = BLOG_HOST
      ? [
          { source: "/", has: [{ type: "host" as const, value: BLOG_HOST }], destination: "/blog" },
          // Framework files, public assets under /blog/, icons, robots and the sitemap are served as they are.
          { source: "/:path((?!_next/|blog/|blog$|icon\\.svg|apple-icon\\.png|favicon\\.ico|robots\\.txt|sitemap\\.xml).*)", has: [{ type: "host" as const, value: BLOG_HOST }], destination: "/blog/:path" },
        ]
      : [];
    return { beforeFiles: blogHost, afterFiles: [{ source: "/:slug.md", destination: "/md/:slug" }], fallback: [] };
  },
  async redirects() {
    const toBlogHost = BLOG_HOST
      ? [
          { source: "/blog", has: [{ type: "host" as const, value: DOCS_HOST }], destination: BLOG_URL, permanent: false },
          { source: "/blog/:path((?!authors/).*)", has: [{ type: "host" as const, value: DOCS_HOST }], destination: `${BLOG_URL}/:path`, permanent: false },
        ]
      : [];
    return [{ source: "/introduction", destination: "/", permanent: true }, ...toBlogHost];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
