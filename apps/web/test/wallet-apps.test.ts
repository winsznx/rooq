import { describe, expect, it } from "vitest";
import { WALLET_APPS, isMobileBrowser } from "@/lib/wallet-apps";

const PAGE = "https://bnb.rooq.trade/app/trade/SOL?mode=perps&side=long#ticket";

const linkFor = (id: string) => {
  const app = WALLET_APPS.find((a) => a.id === id);
  if (!app) throw new Error(`no ${id} link`);
  return new URL(app.link(PAGE));
};

describe("open in wallet links", () => {
  it("MetaMask carries the page's path, query and hash without the scheme", () => {
    const link = linkFor("metamask");
    expect(link.origin).toBe("https://link.metamask.io");
    expect(`${link.pathname}${link.search}${link.hash}`).toBe("/dapp/bnb.rooq.trade/app/trade/SOL?mode=perps&side=long#ticket");
  });

  it.each(["trust", "bitget"])("%s gets the whole page URL back from its url parameter", (id) => {
    const link = linkFor(id);
    expect(link.searchParams.get("url")).toBe(PAGE);
    expect(link.hash).toBe("");
  });

  it("Trust opens the Ethereum-family browser, Bitget its dapp action", () => {
    expect(linkFor("trust").origin).toBe("https://link.trustwallet.com");
    expect(linkFor("trust").searchParams.get("coin_id")).toBe("60");
    expect(linkFor("bitget").origin).toBe("https://bkcode.vip");
    expect(linkFor("bitget").searchParams.get("action")).toBe("dapp");
  });
});

describe("phone detection", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", 5, true],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36", 5, true],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.2 Safari/605.1.15", 5, true],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", 0, false],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", 0, false],
  ])("%s", (ua, touch, mobile) => {
    expect(isMobileBrowser(ua, touch)).toBe(mobile);
  });
});
