import { afterEach, describe, expect, it, vi } from "vitest";
import { BNB_PRIVATE_DEPLOYMENT, isPlaceholderPin, pinFor } from "../lib/private/deployment-pin";

const BNB_RPC = "https://bsc-testnet-rpc.publicnode.com";
const BNB_EXPLORER = "https://testnet.bscscan.com";
const ROBINHOOD_RPC = "https://rpc.testnet.chain.robinhood.com";

/** Every NEXT_PUBLIC_* value is read once at module load, so each build is a fresh module graph. */
async function build<T>(env: Record<string, string | undefined>, load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return load();
}

const BNB = { NEXT_PUBLIC_ROOQ_ENV: "bnb-testnet", NEXT_PUBLIC_PRIVATE_MARKET_MAP: undefined, NEXT_PUBLIC_PRIVATE_POOL_MAP: undefined };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("BNB Chain build", () => {
  it("connects to chain 97 and names it from the chain config, with no settlement layer", async () => {
    const { env, network, copy } = await build(BNB, async () => ({
      env: await import("../lib/env"),
      network: await import("../lib/network"),
      copy: await import("../lib/network-copy"),
    }));
    expect([env.CHAIN.id, env.CHAIN_CONFIG.name, env.RPC_URL, network.PUBLIC_CHAIN.chainId, network.NETWORK_ID]).toEqual([97, "BNB Chain testnet", BNB_RPC, 97, "bnb"]);
    expect(env.txUrl("0xabc")).toBe(`${BNB_EXPLORER}/tx/0xabc`);
    expect(copy.NETWORK_COPY.settlementPending).toBe("Finalizing on BNB Chain testnet");
    expect(Object.values(copy.NETWORK_COPY).join(" ")).not.toMatch(/Robinhood|Ethereum|Elysium|HYPE/);
  });

  it("introduces itself as BNB Chain, leading with BNB", async () => {
    const { CRYPTO_SHARE } = await build(BNB, () => import("../lib/network-copy"));
    expect(CRYPTO_SHARE?.title).toBe("Rooq | Private perps on BNB Chain");
    expect(CRYPTO_SHARE?.description).toMatch(/^Trade BNB, BTC, ETH and eight more perps on BNB Chain/);
  });

  it("allows BNB Chain's RPC in the CSP and not Robinhood Chain's", async () => {
    const csp = await build(BNB, () => import("../lib/csp"));
    expect(csp.connectSources(false)).toEqual(expect.arrayContaining([BNB_RPC, BNB_EXPLORER]));
    expect(csp.connectSources(false)).not.toEqual(expect.arrayContaining([ROBINHOOD_RPC]));
  });

  it("defaults to the deploy's eleven markets, BNB first, perps only", async () => {
    const markets = await build(BNB, () => import("../lib/private/markets"));
    expect([...markets.PRIVATE_MARKET_BY_KEY.entries()].map(([k, id]) => `${k}:${id}`).join(",")).toBe("BNB:1,BTC:2,ETH:3,SOL:4,HYPE:5,PAXG:6,ZEC:7,AAVE:8,TAO:9,LTC:10,VVV:11");
    expect([markets.SPOT_ENABLED, [...markets.PRIVATE_MARKET_BY_KEY.keys()].filter((k) => !markets.CRYPTO_PERPS[k])]).toEqual([false, []]);
  });

  it("selects the deployed BNB pin, so the app reads and trades there", async () => {
    expect(pinFor("bnb-testnet")).toBe(BNB_PRIVATE_DEPLOYMENT);
    expect(isPlaceholderPin(BNB_PRIVATE_DEPLOYMENT)).toBe(false);
    const config = await build(BNB, () => import("../lib/private/config"));
    expect(config.PRIVATE_NOT_DEPLOYED).toBe(false);
  });
});
