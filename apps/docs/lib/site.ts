import { APP_URL, BASE_APP_URL, BNB_APP_URL, DOCS_URL, ELYSIUM_APP_URL, ROBINHOOD_APP_URL, SUPPORT_EMAIL } from "@rooq/config";

export { APP_URL, BLOG_URL, DOCS_URL, SUPPORT_EMAIL } from "@rooq/config";

const host = (url: string): string => new URL(url).host;

/** What `{{key}}` expands to in docs and blog markdown, so links follow the site domain. */
export const CONTENT_VALUES: Readonly<Record<string, string>> = {
  app_url: APP_URL,
  docs_url: DOCS_URL,
  support_email: SUPPORT_EMAIL,
  robinhood_url: ROBINHOOD_APP_URL,
  robinhood_host: host(ROBINHOOD_APP_URL),
  elysium_url: ELYSIUM_APP_URL,
  elysium_host: host(ELYSIUM_APP_URL),
  bnb_url: BNB_APP_URL,
  bnb_host: host(BNB_APP_URL),
  base_url: BASE_APP_URL,
  base_host: host(BASE_APP_URL),
};

export const SITE_NAME = "Rooq Docs";
