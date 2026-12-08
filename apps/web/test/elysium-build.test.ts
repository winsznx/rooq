import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_TESTNET_PIN, deploymentMismatch, ELYSIUM_PRIVATE_DEPLOYMENT, isPlaceholderPin, pinFor, TESTNET_PINS } from "../lib/private/deployment-pin";
import type { MarketView } from "../lib/private/types";

const ELYSIUM_RPC = "https://testnet-rpc.elysium.kinetiq.xyz";
const ELYSIUM_EXPLORER = "https://explorer-elysium-testnet.t.conduit.xyz";
const ROBINHOOD_RPC = "https://rpc.testnet.chain.robinhood.com";
const ROBINHOOD_EXPLORER = "https://explorer.testnet.chain.robinhood.com";

/** Every NEXT_PUBLIC_* value is read once at module load, so each build is a fresh module graph. */
async function build<T>(env: Record<string, string | undefined>, load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return load();
}

function market(id: bigint): MarketView {
  return {
    id, label: `Market ${id}`, collateral: "0x0000000000000000000000000000000000000001", feedId: "0x00", mark: null, markFresh: false, markAgeSeconds: null,
    imrWad: 10n ** 17n, mmrWad: 5n * 10n ** 16n, penaltyBps: 0n, scale: 1n, takerFeeBps: 0n, maxPairSize: 0n, maxCloseSpreadBps: null, maxOiUsdWad: 0n,
    maxFundingPerHourWad: 0n, fundingIndex: 0n, fundingLastEpoch: 0n, fundingEpochs: 0, fundingPerSecondWad: null, history: [],
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("chain selection", () => {
  it("connects an Elysium build to chain 99801 and names it from the chain config", async () => {
    const { env, network, copy } = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet" }, async () => ({
      env: await import("../lib/env"),
      network: await import("../lib/network"),
      copy: await import("../lib/network-copy"),
    }));
    expect([env.CHAIN.id, env.CHAIN_CONFIG.name, env.RPC_URL]).toEqual([99801, "Elysium testnet", ELYSIUM_RPC]);
    expect(env.txUrl("0xabc")).toBe(`${ELYSIUM_EXPLORER}/tx/0xabc`);
    expect(network.PUBLIC_CHAIN.chainId).toBe(99801);
    expect(copy.NETWORK_COPY.wrongNetwork).toBe("Switch to Elysium testnet to continue.");
    expect(Object.values(copy.NETWORK_COPY).join(" ")).not.toMatch(/Robinhood|Ethereum/);
  });

  it("keeps the Robinhood Chain testnet build on 46630 with the shared copy", async () => {
    const { env, network, copy } = await build({ NEXT_PUBLIC_ROOQ_ENV: "testnet" }, async () => ({
      env: await import("../lib/env"),
      network: await import("../lib/network"),
      copy: await import("../lib/network-copy"),
    }));
    expect([env.CHAIN.id, network.IS_ELYSIUM, network.PUBLIC_CHAIN.chainId]).toEqual([46630, false, 46630]);
    expect(copy.NETWORK_COPY.wrongNetwork).toBe("Switch to Robinhood Chain testnet to continue.");
  });

  it("allows only the build's own public chain in the CSP", async () => {
    const elysium = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet" }, () => import("../lib/csp"));
    expect(elysium.connectSources(false)).toEqual(expect.arrayContaining([ELYSIUM_RPC, ELYSIUM_EXPLORER]));
    expect(elysium.connectSources(false)).not.toEqual(expect.arrayContaining([ROBINHOOD_RPC]));

    for (const id of ["testnet", undefined]) {
      const robinhood = await build({ NEXT_PUBLIC_ROOQ_ENV: id }, () => import("../lib/csp"));
      const sources = robinhood.connectSources(false);
      expect(sources).toEqual(expect.arrayContaining([ROBINHOOD_RPC, ROBINHOOD_EXPLORER]));
      expect(sources.some((s) => s.includes("elysium"))).toBe(false);
    }
  });

  it("lists the Elysium deployment's contracts, not Robinhood Chain's, in an Elysium inspector", async () => {
    // #given an Elysium build
    const { inspect, actions } = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet" }, async () => ({
      inspect: await import("../lib/inspect/inspect"),
      actions: await import("../lib/inspect/rooq-actions"),
    }));
    // #then the inspector reads chain 99801, names the Elysium pool and doesn't recognise the Robinhood Chain M36 pool
    expect([inspect.INSPECT_CHAIN.chainId, actions.ROOQ_CONTRACTS.pool?.address, inspect.partyOf("0x4285fb6228ddE782782086f241f8Aa89fDDFb364").label]).toEqual([
      99801,
      ELYSIUM_PRIVATE_DEPLOYMENT.pool,
      null,
    ]);
  });
});

describe("Elysium deployment pin", () => {
  it("is selected only by the Elysium environment", () => {
    expect(pinFor("elysium-testnet")).toBe(ELYSIUM_PRIVATE_DEPLOYMENT);
    expect(pinFor("testnet")).toBe(TESTNET_PINS[ACTIVE_TESTNET_PIN]);
    expect([pinFor("local"), pinFor("local-fork")]).toEqual([null, null]);
    expect(ELYSIUM_PRIVATE_DEPLOYMENT.chainId).toBe(99801);
  });

  it("names the live Elysium deployment, whose id binds chain 99801 to its pool", () => {
    // #given the pin filled after the Nov 30 broadcast
    // #then it is a real deployment and its id is (chain << 160) | pool
    expect([isPlaceholderPin(ELYSIUM_PRIVATE_DEPLOYMENT), ELYSIUM_PRIVATE_DEPLOYMENT.deploymentId]).toEqual([false, (99801n << 160n) | BigInt(ELYSIUM_PRIVATE_DEPLOYMENT.pool)]);
  });

  it("refuses a read API that announces a different pool", () => {
    // #given an announcement that names another contract
    const announced = { pool: "0x000000000000000000000000000000000000dEaD", spot: null, asset: ELYSIUM_PRIVATE_DEPLOYMENT.asset, deploymentId: ((99801n << 160n) | 0xdeadn).toString() } as const;
    // #then it doesn't match the pin
    expect(deploymentMismatch(announced, ELYSIUM_PRIVATE_DEPLOYMENT, 99801)).not.toBeNull();
  });

  it("counts the Elysium build as deployed", async () => {
    const config = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet" }, () => import("../lib/private/config"));
    expect(config.PRIVATE_NOT_DEPLOYED).toBe(false);
  });

  it("leaves the Robinhood Chain testnet build deployed", async () => {
    const config = await build({ NEXT_PUBLIC_ROOQ_ENV: "testnet" }, () => import("../lib/private/config"));
    expect([config.PRIVATE_NOT_DEPLOYED, config.PRIVATE_DEPLOYMENT_PIN]).toEqual([false, TESTNET_PINS.m36]);
  });
});

describe("Elysium market list", () => {
  it("lists BTC, ETH and HYPE perps as crypto, perps only, from the market map", async () => {
    const { list, markets } = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet", NEXT_PUBLIC_PRIVATE_MARKET_MAP: "BTC:1,ETH:2,HYPE:3", NEXT_PUBLIC_PRIVATE_POOL_MAP: "" }, async () => ({
      list: await import("../lib/private/market-list"),
      markets: await import("../lib/private/markets"),
    }));
    const listed = list.listedMarkets({ markets: [market(1n), market(2n), market(3n)], pools: [] });
    expect(listed.map((m) => [m.key, m.symbol, m.name, m.logoUrl, m.assetClass, m.isTestFixture, m.pool])).toEqual([
      ["BTC", "BTC", "Bitcoin", "/logos/btc.png", "crypto", false, null],
      ["ETH", "ETH", "Ethereum", "/logos/eth.png", "crypto", false, null],
      ["HYPE", "HYPE", "Hyperliquid", "/logos/hype.png", "crypto", false, null],
    ]);
    expect(markets.SPOT_ENABLED).toBe(false);
  });

  it("defaults to the eleven Hyperliquid-priced crypto markets and no spot when the maps are unset", async () => {
    const markets = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet", NEXT_PUBLIC_PRIVATE_MARKET_MAP: undefined, NEXT_PUBLIC_PRIVATE_POOL_MAP: undefined }, () => import("../lib/private/markets"));
    expect([...markets.PRIVATE_MARKET_BY_KEY.keys()]).toEqual(["BTC", "ETH", "PAXG", "HYPE", "SOL", "ZEC", "BNB", "AAVE", "TAO", "LTC", "VVV"]);
    expect([markets.PRIVATE_POOL_BY_KEY.size, markets.SPOT_ENABLED]).toEqual([0, false]);
  });

  it("gives every default Elysium market a crypto name and logo", async () => {
    const markets = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet", NEXT_PUBLIC_PRIVATE_MARKET_MAP: undefined, NEXT_PUBLIC_PRIVATE_POOL_MAP: undefined }, () => import("../lib/private/markets"));
    const missing = [...markets.PRIVATE_MARKET_BY_KEY.keys()].filter((k) => !markets.CRYPTO_PERPS[k]);
    expect(missing).toEqual([]);
  });

  it("never gives an Elysium market a Stock Token identity, even under a stock ticker", async () => {
    const list = await build({ NEXT_PUBLIC_ROOQ_ENV: "elysium-testnet", NEXT_PUBLIC_PRIVATE_MARKET_MAP: "TSLA:1,AMZN:2", NEXT_PUBLIC_PRIVATE_POOL_MAP: "" }, () => import("../lib/private/market-list"));
    const listed = list.listedMarkets({ markets: [market(1n), market(2n)], pools: [] });
    // TSLA is a listed stock perp. AMZN is a Stock Token on Robinhood Chain only, so here it borrows nothing from it.
    expect(listed.map((m) => [m.name, m.logoUrl, m.assetClass])).toEqual([["Tesla", "/logos/tsla.png", "stock"], ["AMZN", null, "crypto"]]);
  });

  it("keeps the local defaults and spot for a build without an environment", async () => {
    const markets = await build({ NEXT_PUBLIC_ROOQ_ENV: undefined, NEXT_PUBLIC_PRIVATE_MARKET_MAP: undefined, NEXT_PUBLIC_PRIVATE_POOL_MAP: undefined }, () => import("../lib/private/markets"));
    expect([[...markets.PRIVATE_MARKET_BY_KEY.keys()], [...markets.PRIVATE_POOL_BY_KEY.keys()], markets.SPOT_ENABLED]).toEqual([["TSLA", "AMZN"], ["TSLA"], true]);
  });
});
