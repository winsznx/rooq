import { BASE_LIVE, CHAINS, FAUCETS, type ChainConfig } from "@rooq/config";
import { ENV } from "./env";

/**
 * Each public network is its own build of this app. Robinhood Chain lists Stock Tokens beside crypto perps; Elysium, BNB
 * Chain and Base are crypto networks: perps only, against a Test USDC fixture with a public faucet, priced from Hyperliquid's
 * oracle. Base's perps include stocks, gold, oil and the S&P 500 from Hyperliquid's xyz dex.
 */
export type NetworkId = "robinhood" | "elysium" | "bnb" | "base";

export interface CryptoNetwork {
  readonly id: Exclude<NetworkId, "robinhood">;
  /** The chain as a reader says it: "Elysium", "BNB Chain", "Base". */
  readonly name: string;
  /** Where its gas token comes from, and what to call that page. */
  readonly gasFaucetUrl: string;
  readonly gasFaucetLabel: string;
  /** Three tickers that open the share copy, most recognizable on this chain first. */
  readonly leadTickers: readonly [string, string, string];
}

const CRYPTO_NETWORKS: Readonly<Record<CryptoNetwork["id"], CryptoNetwork>> = {
  elysium: { id: "elysium", name: "Elysium", gasFaucetUrl: FAUCETS.elysium, gasFaucetLabel: "Elysium faucet", leadTickers: ["BTC", "ETH", "HYPE"] },
  bnb: { id: "bnb", name: "BNB Chain", gasFaucetUrl: FAUCETS.bnb, gasFaucetLabel: "BNB Chain faucet", leadTickers: ["BNB", "BTC", "ETH"] },
  base: { id: "base", name: "Base", gasFaucetUrl: FAUCETS.base, gasFaucetLabel: "Base Sepolia faucets", leadTickers: ["BTC", "ETH", "TSLA"] },
};

export const NETWORK_ID: NetworkId = ENV === "elysium-testnet" ? "elysium" : ENV === "bnb-testnet" ? "bnb" : ENV === "base-sepolia" ? "base" : "robinhood";
export const IS_ELYSIUM: boolean = NETWORK_ID === "elysium";

/** The crypto network this build serves, or null on Robinhood Chain and local builds. */
export const CRYPTO_NETWORK: CryptoNetwork | null = NETWORK_ID === "robinhood" ? null : CRYPTO_NETWORKS[NETWORK_ID];

/**
 * The public testnet the inspector reads and the CSP allows. Local builds have always read Robinhood Chain testnet here, so
 * only a crypto network build switches.
 */
export const PUBLIC_CHAIN: ChainConfig = CRYPTO_NETWORK ? CHAINS[ENV] : CHAINS.testnet;

/**
 * Whether this build names Base: always on the Base build, elsewhere only once NEXT_PUBLIC_BASE_LIVE=1 marks the launch, so
 * no site mentions Base before it is announced.
 */
export const BASE_LISTED: boolean = NETWORK_ID === "base" || BASE_LIVE;
