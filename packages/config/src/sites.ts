/**
 * Public hostnames, each set once. `NEXT_PUBLIC_DOCS_URL` moves the docs site and every link to it.
 * Local development falls back to the docs dev server.
 */
const isProduction = process.env.NODE_ENV === "production";

export const DOCS_URL: string = trimSlash(process.env.NEXT_PUBLIC_DOCS_URL ?? (isProduction ? "https://docs.rooq.trade" : "http://localhost:3300"));
export const APP_URL: string = trimSlash(process.env.NEXT_PUBLIC_APP_URL ?? (isProduction ? "https://rooq.trade" : "http://localhost:3200"));
export const SUPPORT_EMAIL: string = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "contact@rooq.trade";
/** The blog's root. Served by the docs app from /blog; in production it has its own host, which the docs app rewrites. */
export const BLOG_URL: string = trimSlash(process.env.NEXT_PUBLIC_BLOG_URL ?? (isProduction ? "https://blog.rooq.trade" : `${DOCS_URL}/blog`));

/** A page on the docs site, for links from other apps. */
export function docsUrl(path = ""): string {
  return path === "" ? DOCS_URL : `${DOCS_URL}/${path.replace(/^\/+/, "")}`;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Public testnet faucets: test ETH, Stock Tokens and USDG on Robinhood Chain; HYPE on Elysium; tBNB on BNB Chain. */
export const FAUCETS = {
  robinhood: "https://faucet.testnet.chain.robinhood.com",
  paxos: "https://faucet.paxos.com",
  /** Kinetiq's faucet for HYPE, the gas token on Elysium testnet. */
  elysium: "https://elysium.kinetiq.xyz/testnet-faucet",
  /** BNB Chain's faucet for tBNB, the gas token on BNB Chain testnet. */
  bnb: "https://www.bnbchain.org/en/testnet-faucet",
} as const;

/** Rooq's account on X. */
export const X_URL = "https://x.com/rooqtrade";
export const X_HANDLE = "@rooqtrade";
