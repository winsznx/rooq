import { CHAINS, FAUCETS, type ChainConfig } from "@rooq/config";
import { ENV } from "./env";

/** Elysium is its own deployment of this app: another chain, collateral, faucet and market list. */
export const IS_ELYSIUM: boolean = ENV === "elysium-testnet";

/**
 * The public testnet the inspector reads and the CSP allows. Local builds have always read Robinhood Chain testnet
 * here, so only an Elysium build switches.
 */
export const PUBLIC_CHAIN: ChainConfig = IS_ELYSIUM ? CHAINS["elysium-testnet"] : CHAINS.testnet;

export const ELYSIUM_FAUCET_URL: string = FAUCETS.elysium;
