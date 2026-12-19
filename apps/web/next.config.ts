import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";
import { builderDataSuffix } from "./lib/builder-code";
import { CHAIN_CONFIG } from "./lib/env";
import { connectSources } from "./lib/csp";

const isDev = process.env.NODE_ENV !== "production";

function gitRevision(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** A dated id stands in when the checkout has no commit to name. Development keeps the status bar's "dev". */
const buildId = isDev ? null : process.env.NEXT_PUBLIC_BUILD_ID ?? process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? gitRevision() ?? new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

/**
 * Unique to every build, unlike NEXT_PUBLIC_BUILD_ID (a fixed label on the hosted projects). An open tab compares its own
 * with /api/version to know a newer deployment is live.
 */
const deployId = isDev ? null : process.env.VERCEL_DEPLOYMENT_ID ?? `${Date.now().toString(36)}`;

// Throws on a malformed Builder Code, so the build stops rather than shipping a site whose sends would fail.
builderDataSuffix(CHAIN_CONFIG.chainId, process.env.NEXT_PUBLIC_BASE_BUILDER_CODE);

const connect = connectSources(isDev).join(" ");

/** This site's read API. Finished history blocks are proxied through the site so Vercel's CDN can keep them near visitors. */
const readUrl = process.env.NEXT_PUBLIC_PRIVATE_READ_URL ?? "http://127.0.0.1:8710";

/** For pages outside /app. The app itself gets a per-request nonce policy from proxy.ts. */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src ${connect}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  env: { ...(buildId ? { NEXT_PUBLIC_BUILD_ID: buildId } : {}), ...(deployId ? { NEXT_PUBLIC_DEPLOY_ID: deployId } : {}) },
  reactStrictMode: true,
  turbopack: { resolveAlias: { "@base-org/account": "./lib/empty-module.ts" } },
  agentRules: false,
  transpilePackages: ["@rooq/sdk", "@rooq/config", "@rooq/ui", "@rooq/private-sdk"],
  typedRoutes: true,
  poweredByHeader: false,
  // Share cards for markets not known at build time render on request and read these from disk.
  outputFileTracingIncludes: { "/app/trade/**": ["./lib/og/fonts/**", "./public/logos/**", "./public/brand/logos/horizontal-reversed.svg"] },
  images: {
    remotePatterns: [],
  },
  // Posts and cards link the short form, so it has to keep working.
  async rewrites() {
    return [{ source: "/_history/:kind/:chunk", destination: `${readUrl}/v1/history/:kind/:chunk` }];
  },
  async redirects() {
    return [{ source: "/competition", destination: "/app/competition", permanent: false }];
  },
  async headers() {
    return [
      // Projects made before April 2026 cache proxied responses only when asked to. The read API marks each block immutable.
      { source: "/_history/:path*", headers: [{ key: "x-vercel-enable-rewrite-caching", value: "1" }] },
      { source: "/((?!app(?:/|$)).*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Threaded proving needs SharedArrayBuffer. Safari and every iOS wallet browser isolate only with `require-corp`
          // (they ignore `credentialless`), so phones proved on one thread. Every image, font and script is same-origin
          // (see the CSP) and the API and RPC are read with CORS, so nothing loaded here needs a CORP header. The app only
          // ships injected wallets, which `same-origin` does not affect (a popup-based wallet would need rework).
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
        ],
      },
    ];
  },
};

export default nextConfig;
