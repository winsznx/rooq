/**
 * Public hostnames, each set once. `NEXT_PUBLIC_SITE_DOMAIN` moves every site to another domain at once; a site's own
 * `NEXT_PUBLIC_*_URL` still overrides it. Local development falls back to the dev servers.
 * The API hosts and the support address stay on rooq.trade whatever the site domain is.
 */
const isProduction = process.env.NODE_ENV === "production";

export const SITE_DOMAIN: string = process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "rooq.trade";

function siteUrl(subdomain: string): string {
  return `https://${subdomain ? `${subdomain}.` : ""}${SITE_DOMAIN}`;
}

export const DOCS_URL: string = trimSlash(process.env.NEXT_PUBLIC_DOCS_URL ?? (isProduction ? siteUrl("docs") : "http://localhost:3300"));
export const APP_URL: string = trimSlash(process.env.NEXT_PUBLIC_APP_URL ?? (isProduction ? siteUrl("") : "http://localhost:3200"));
export const SUPPORT_EMAIL: string = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "contact@rooq.trade";
/** The blog's root. Served by the docs app from /blog; in production it has its own host, which the docs app rewrites. */
export const BLOG_URL: string = trimSlash(process.env.NEXT_PUBLIC_BLOG_URL ?? (isProduction ? siteUrl("blog") : `${DOCS_URL}/blog`));
/** The Robinhood Chain app, wherever this build runs. Links from the docs and the other networks' apps use these three. */
export const ROBINHOOD_APP_URL: string = siteUrl("");
export const ELYSIUM_APP_URL: string = siteUrl("elysium");
export const BNB_APP_URL: string = siteUrl("bnb");
export const BASE_APP_URL: string = siteUrl("base");
/**
 * Base Sepolia stays out of every other site's lists until it launches: set NEXT_PUBLIC_BASE_LIVE=1 on a build to name it.
 * The Base build itself always names Base.
 */
export const BASE_LIVE: boolean = process.env.NEXT_PUBLIC_BASE_LIVE === "1";

/** Every host the public sites answer on, for telling our own pages apart from referrers. */
export const SITE_HOSTS: readonly string[] = [...new Set(["", "www", "elysium", "bnb", "base", "docs", "blog"].flatMap((sub) => [SITE_DOMAIN, "rooq.trade"].map((domain) => (sub ? `${sub}.${domain}` : domain))))];

/** Registrable domains every public site answers on. rooq.trade is the main one; rooq.space serves the same sites. */
export const SITE_DOMAINS: readonly string[] = ["rooq.trade", "rooq.space"];
/** API hosts stay on rooq.trade whichever domain the visitor is on. */
const API_HOST = /(^|\.)([a-z]+-)?api\./;

/**
 * Moves a link to one of our sites onto the registrable domain the visitor is browsing, swapping only the domain:
 * docs.rooq.space on a rooq.trade page becomes docs.rooq.trade. Anything else (API hosts, other sites, localhost and
 * previews) comes back unchanged.
 */
export function onVisitorDomain(url: string, visitorHostname: string): string {
  const visitorDomain = SITE_DOMAINS.find((d) => visitorHostname === d || visitorHostname.endsWith(`.${d}`));
  if (!visitorDomain) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const linkDomain = SITE_DOMAINS.find((d) => parsed.hostname === d || parsed.hostname.endsWith(`.${d}`));
  if (!linkDomain || linkDomain === visitorDomain || API_HOST.test(parsed.hostname)) return url;
  parsed.hostname = `${parsed.hostname.slice(0, -linkDomain.length)}${visitorDomain}`;
  return parsed.toString();
}

/** A page on the docs site, for links from other apps. */
export function docsUrl(path = ""): string {
  return path === "" ? DOCS_URL : `${DOCS_URL}/${path.replace(/^\/+/, "")}`;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Public testnet faucets: test ETH, Stock Tokens and USDG on Robinhood Chain; HYPE on Elysium; tBNB on BNB Chain; ETH on
 * Base Sepolia.
 */
export const FAUCETS = {
  robinhood: "https://faucet.testnet.chain.robinhood.com",
  paxos: "https://faucet.paxos.com",
  /** Kinetiq's faucet for HYPE, the gas token on Elysium testnet. */
  elysium: "https://elysium.kinetiq.xyz/testnet-faucet",
  /** BNB Chain's faucet for tBNB, the gas token on BNB Chain testnet. */
  bnb: "https://www.bnbchain.org/en/testnet-faucet",
  /** Base's own list of Base Sepolia ETH faucets. */
  base: "https://docs.base.org/base-chain/network-information/network-faucets",
} as const;

/** Rooq's account on X. */
export const X_URL = "https://x.com/rooqtrade";
export const X_HANDLE = "@rooqtrade";

/** Rooq's Telegram group. */
export const TELEGRAM_URL = "https://t.me/rooq_trade";
