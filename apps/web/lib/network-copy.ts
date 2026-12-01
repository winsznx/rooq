import { copy } from "@rooq/ui";
import { CHAIN_CONFIG } from "./env";
import { IS_ELYSIUM } from "./network";

/**
 * Copy that names the network. The shared strings in @rooq/ui name Robinhood Chain and Ethereum, so an Elysium build
 * derives its own from the chain config. Every other build keeps the shared strings unchanged.
 */
const settlement = CHAIN_CONFIG.settlementLayer ?? CHAIN_CONFIG.name;

export const NETWORK_COPY: {
  readonly wrongNetwork: string;
  readonly wrongChainBody: string;
  readonly confirmed: string;
  readonly settlementPending: string;
  readonly settlementFinal: string;
} = IS_ELYSIUM
  ? {
      wrongNetwork: `Switch to ${CHAIN_CONFIG.name} to continue.`,
      wrongChainBody: `Rooq is running on ${CHAIN_CONFIG.name}.`,
      confirmed: `Confirmed on ${CHAIN_CONFIG.name}`,
      settlementPending: `${settlement} settlement pending`,
      settlementFinal: `Final on ${settlement}`,
    }
  : {
      wrongNetwork: copy.errors.wrongNetwork,
      wrongChainBody: copy.connect.wrongChainBody,
      confirmed: copy.activity.confirmed,
      settlementPending: copy.activity.l1Pending,
      settlementFinal: "Final on Ethereum",
    };
