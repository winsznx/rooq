import { afterEach, describe, expect, it, vi } from "vitest";
import { Attribution } from "ox/erc8021";
import { BASE_PRIVATE_DEPLOYMENT, isPlaceholderPin, pinFor } from "../lib/private/deployment-pin";

const BASE_RPC = "https://sepolia.base.org";
const BASE_EXPLORER = "https://sepolia.basescan.org";
const ROBINHOOD_RPC = "https://rpc.testnet.chain.robinhood.com";
const CODE = "bc_a1b2c3d4";
const ERC_8021_MARKER = "80218021802180218021802180218021";

/** Every NEXT_PUBLIC_* value is read once at module load, so each build is a fresh module graph. */
async function build<T>(env: Record<string, string | undefined>, load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return load();
}

const BASE = { NEXT_PUBLIC_ROOQ_ENV: "base-sepolia", NEXT_PUBLIC_PRIVATE_MARKET_MAP: undefined, NEXT_PUBLIC_PRIVATE_POOL_MAP: undefined, NEXT_PUBLIC_BASE_LIVE: undefined, NEXT_PUBLIC_BASE_BUILDER_CODE: undefined };
const ROBINHOOD = { ...BASE, NEXT_PUBLIC_ROOQ_ENV: "testnet" };
const BNB = { ...BASE, NEXT_PUBLIC_ROOQ_ENV: "bnb-testnet" };
const ELYSIUM = { ...BASE, NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Base Sepolia build", () => {
  it("connects to chain 84532 and names it from the chain config, settling to Ethereum Sepolia", async () => {
    // #given the Base build #when its env, network and copy load
    const { env, network, copy } = await build(BASE, async () => ({
      env: await import("../lib/env"),
      network: await import("../lib/network"),
      copy: await import("../lib/network-copy"),
    }));
    // #then every chain fact is Base Sepolia's and no other network is named
    expect([env.CHAIN.id, env.CHAIN_CONFIG.name, env.RPC_URL, network.PUBLIC_CHAIN.chainId, network.NETWORK_ID]).toEqual([84532, "Base Sepolia", BASE_RPC, 84532, "base"]);
    expect(env.txUrl("0xabc")).toBe(`${BASE_EXPLORER}/tx/0xabc`);
    expect(copy.NETWORK_COPY.settlementPending).toBe("Ethereum Sepolia settlement pending");
    expect(Object.values(copy.NETWORK_COPY).join(" ")).not.toMatch(/Robinhood|Elysium|BNB|HYPE/);
  });

  it("introduces itself as Base, leading with BTC, ETH and TSLA", async () => {
    const { CRYPTO_SHARE } = await build(BASE, () => import("../lib/network-copy"));
    expect([CRYPTO_SHARE?.title, CRYPTO_SHARE?.description.startsWith("Trade BTC, ETH, TSLA and nine more perps on Base")]).toEqual(["Rooq | Private perps on Base", true]);
  });

  it("allows Base Sepolia's RPC and explorer in the CSP and not Robinhood Chain's", async () => {
    const csp = await build(BASE, () => import("../lib/csp"));
    expect(csp.connectSources(false)).toEqual(expect.arrayContaining([BASE_RPC, BASE_EXPLORER]));
    expect(csp.connectSources(false)).not.toEqual(expect.arrayContaining([ROBINHOOD_RPC]));
  });

  it("defaults to the deploy's twelve markets in deploy order, perps only", async () => {
    const markets = await build(BASE, () => import("../lib/private/markets"));
    expect([[...markets.PRIVATE_MARKET_BY_KEY.entries()].map(([k, id]) => `${k}:${id}`).join(","), markets.SPOT_ENABLED]).toEqual([
      "BTC:1,ETH:2,SOL:3,COIN:4,TSLA:5,NVDA:6,AAPL:7,HOOD:8,CRCL:9,GOLD:10,CL:11,SP500:12",
      false,
    ]);
  });

  it("gives every market a real logo and its own class: crypto, stock, commodity or index", async () => {
    // #given the Base market list #when each key's identity is read from static config
    const { listedIdentity, LISTED_KEYS } = await build(BASE, () => import("../lib/private/market-list"));
    const identities = LISTED_KEYS.map((k) => listedIdentity(k));
    // #then none falls back to a placeholder and the classes match what each market tracks
    expect(identities.map((i) => [i?.symbol, i?.assetClass, i?.logoUrl])).toEqual([
      ["BTC", "crypto", "/logos/btc.png"],
      ["ETH", "crypto", "/logos/eth.png"],
      ["SOL", "crypto", "/logos/sol.png"],
      ["COIN", "stock", "/logos/coin.png"],
      ["TSLA", "stock", "/logos/tsla.png"],
      ["NVDA", "stock", "/logos/nvda.png"],
      ["AAPL", "stock", "/logos/aapl.png"],
      ["HOOD", "stock", "/logos/hood.png"],
      ["CRCL", "stock", "/logos/crcl.png"],
      ["GOLD", "commodity", "/logos/gold.png"],
      ["CL", "commodity", "/logos/cl.png"],
      ["SP500", "index", "/logos/sp500.png"],
    ]);
  });

  it("draws candles for every Base market from Hyperliquid", async () => {
    const { candleCoinFor } = await import("../lib/candles/candles");
    const keys = ["BTC", "ETH", "SOL", "COIN", "TSLA", "NVDA", "AAPL", "HOOD", "CRCL", "GOLD", "CL", "SP500"];
    expect(keys.map(candleCoinFor)).toEqual(["BTC", "ETH", "SOL", "xyz:COIN", "xyz:TSLA", "xyz:NVDA", "xyz:AAPL", "xyz:HOOD", "xyz:CRCL", "xyz:GOLD", "xyz:CL", "xyz:SP500"]);
  });

  it("selects the Base pin, which stays a placeholder until the deploy fills it, so the app reads and sends nothing", async () => {
    expect([pinFor("base-sepolia"), isPlaceholderPin(BASE_PRIVATE_DEPLOYMENT), BASE_PRIVATE_DEPLOYMENT.accountDomain]).toEqual([BASE_PRIVATE_DEPLOYMENT, true, "base.rooq.trade"]);
    const config = await build(BASE, () => import("../lib/private/config"));
    expect(config.PRIVATE_NOT_DEPLOYED).toBe(true);
  });
});

describe("Base before launch", () => {
  it("the Robinhood Chain, BNB Chain and Elysium builds don't name Base until NEXT_PUBLIC_BASE_LIVE=1", async () => {
    const listed = [];
    for (const env of [ROBINHOOD, BNB, ELYSIUM]) listed.push((await build(env, () => import("../lib/network"))).BASE_LISTED);
    expect(listed).toEqual([false, false, false]);
  });

  it("the Base build always names Base", async () => {
    expect((await build(BASE, () => import("../lib/network"))).BASE_LISTED).toBe(true);
  });

  it("at launch, NEXT_PUBLIC_BASE_LIVE=1 lists Base on the other builds and adds its stats", async () => {
    const live = { ...ROBINHOOD, NEXT_PUBLIC_BASE_LIVE: "1" };
    const { network, stats } = await build(live, async () => ({ network: await import("../lib/network"), stats: await import("../lib/stats") }));
    expect([network.BASE_LISTED, stats.STATS_SOURCES.map((s) => s.network)]).toEqual([true, ["Robinhood Chain", "BNB Chain", "Elysium", "Base"]]);
  });

  it("before launch the public stats read only the three live networks", async () => {
    const stats = await build(ROBINHOOD, () => import("../lib/stats"));
    expect(stats.STATS_SOURCES.map((s) => s.network)).toEqual(["Robinhood Chain", "BNB Chain", "Elysium"]);
  });
});

describe("Base Builder Code (ERC-8021)", () => {
  it("on the Base build every wallet transaction carries the code, readable by Base's indexer", async () => {
    // #given the code base.dev issued, set on the Base build
    const { BUILDER_DATA_SUFFIX } = await build({ ...BASE, NEXT_PUBLIC_BASE_BUILDER_CODE: CODE }, () => import("../lib/builder-code"));
    // #when it trails a call's data #then the ERC-8021 marker ends it and the code decodes back
    expect(BUILDER_DATA_SUFFIX?.endsWith(ERC_8021_MARKER)).toBe(true);
    expect(Attribution.fromData(`0xa9059cbb${BUILDER_DATA_SUFFIX!.slice(2)}`)).toEqual({ codes: [CODE], id: 0 });
  });

  it("the Robinhood Chain, BNB Chain and Elysium builds send nothing extra, even with the code set", async () => {
    const suffixes = [];
    for (const env of [ROBINHOOD, BNB, ELYSIUM]) suffixes.push((await build({ ...env, NEXT_PUBLIC_BASE_BUILDER_CODE: CODE }, () => import("../lib/builder-code"))).BUILDER_DATA_SUFFIX);
    expect(suffixes).toEqual([undefined, undefined, undefined]);
  });

  it("the Base build without a code sends nothing extra", async () => {
    expect((await build(BASE, () => import("../lib/builder-code"))).BUILDER_DATA_SUFFIX).toBeUndefined();
  });

  it("a malformed code fails the build instead of shipping", async () => {
    const { builderDataSuffix } = await import("../lib/builder-code");
    expect(() => builderDataSuffix(84532, "bc_one,bc_two")).toThrow("NEXT_PUBLIC_BASE_BUILDER_CODE");
  });
});
