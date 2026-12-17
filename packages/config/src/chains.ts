import type { Address } from "./types";

export type EnvironmentId = "local" | "local-fork" | "testnet" | "elysium-testnet" | "bnb-testnet" | "base-sepolia";

export interface ChainConfig {
  readonly environment: EnvironmentId;
  readonly chainId: number;
  readonly name: string;
  readonly rpcUrls: readonly string[];
  readonly explorerUrl: string | null;
  readonly nativeCurrency: { readonly name: string; readonly symbol: string; readonly decimals: number };
  /** Robinhood Chain is an Arbitrum Orbit chain; a sequencer receipt is not Ethereum finality. */
  readonly settlementLayer: string | null;
  readonly isTestnet: true;
}

/**
 * Verified 2026-11-07: eth_chainId on https://rpc.testnet.chain.robinhood.com returned 0xb626 (46630),
 * and https://docs.robinhood.com/chain/connecting lists the explorer and RPC below.
 */
export const ROBINHOOD_TESTNET: ChainConfig = {
  environment: "testnet",
  chainId: 46630,
  name: "Robinhood Chain testnet",
  rpcUrls: ["https://rpc.testnet.chain.robinhood.com"],
  explorerUrl: "https://explorer.testnet.chain.robinhood.com",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  settlementLayer: "Ethereum Sepolia",
  isTestnet: true,
};

/**
 * Kinetiq's Elysium testnet, an EVM chain that settles to HyperEVM testnet (998) and pays gas in HYPE.
 * Verified 2026-11-26: eth_chainId on the RPC below returned 99801 and the Conduit explorer answered.
 * No Hyperliquid or HyperCore integration is implied: Kinetiq describes HyperCore connectivity as planned.
 */
export const ELYSIUM_TESTNET: ChainConfig = {
  environment: "elysium-testnet",
  chainId: 99801,
  name: "Elysium testnet",
  rpcUrls: ["https://testnet-rpc.elysium.kinetiq.xyz"],
  explorerUrl: "https://explorer-elysium-testnet.t.conduit.xyz",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  settlementLayer: "HyperEVM testnet",
  isTestnet: true,
};

/**
 * BNB Smart Chain testnet, an L1 that pays gas in tBNB. Verified 2026-12-02: eth_chainId on the RPC below returned 97 and
 * Safe v1.4.1 is deployed at its canonical addresses.
 */
export const BNB_TESTNET: ChainConfig = {
  environment: "bnb-testnet",
  chainId: 97,
  name: "BNB Chain testnet",
  rpcUrls: ["https://bsc-testnet-rpc.publicnode.com"],
  explorerUrl: "https://testnet.bscscan.com",
  nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
  settlementLayer: null,
  isTestnet: true,
};

/**
 * Base Sepolia, Base's testnet: an OP Stack L2 that settles to Ethereum Sepolia and pays gas in ETH. Verified 2026-12-17:
 * eth_chainId on the RPC below returned 84532, and Safe v1.4.1 and Multicall3 are deployed at their canonical addresses.
 * The RPC is Base's own endpoint, which Rooq also sends through.
 */
export const BASE_SEPOLIA: ChainConfig = {
  environment: "base-sepolia",
  chainId: 84532,
  name: "Base Sepolia",
  rpcUrls: ["https://sepolia.base.org"],
  explorerUrl: "https://sepolia.basescan.org",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  settlementLayer: "Ethereum Sepolia",
  isTestnet: true,
};

/** Plain anvil with mock fixtures. Used by Foundry tests, E2E and offline development. */
export const LOCAL_ANVIL: ChainConfig = {
  environment: "local",
  chainId: 31337,
  name: "Local anvil",
  rpcUrls: ["http://127.0.0.1:8545"],
  explorerUrl: null,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  settlementLayer: null,
  isTestnet: true,
};

/**
 * Anvil forked from Robinhood Chain testnet. Keeps chain id 46630 so canonical Stock Token and USDG
 * addresses resolve to their real bytecode. Never confuse its receipts with real testnet receipts:
 * the UI labels this environment "Local fork".
 */
export const LOCAL_FORK: ChainConfig = {
  ...ROBINHOOD_TESTNET,
  environment: "local-fork",
  name: "Local fork of Robinhood Chain testnet",
  rpcUrls: ["http://127.0.0.1:8546"],
  explorerUrl: null,
  settlementLayer: null,
};

export const CHAINS: Record<EnvironmentId, ChainConfig> = {
  local: LOCAL_ANVIL,
  "local-fork": LOCAL_FORK,
  testnet: ROBINHOOD_TESTNET,
  "elysium-testnet": ELYSIUM_TESTNET,
  "bnb-testnet": BNB_TESTNET,
  "base-sepolia": BASE_SEPOLIA,
};

/** Mainnet is intentionally absent. It requires the audited release gate in docs/known-risks.md. */
export const MAINNET_CHAIN_ID_BLOCKED = 4663;

export function explorerTxUrl(chain: ChainConfig, hash: string): string | null {
  return chain.explorerUrl ? `${chain.explorerUrl}/tx/${hash}` : null;
}

export function explorerAddressUrl(chain: ChainConfig, address: Address): string | null {
  return chain.explorerUrl ? `${chain.explorerUrl}/address/${address}` : null;
}
