import { copy } from "@rooq/ui";
import { CHAIN_CONFIG } from "./env";
import { CRYPTO_NETWORK } from "./network";
import { PRIVATE_MARKET_BY_KEY } from "./private/markets";

/**
 * Copy that names the network. The shared strings in @rooq/ui name Robinhood Chain and Ethereum, so a crypto network build
 * derives its own from the chain config. Every other build keeps the shared strings unchanged. An L1 like BNB Chain has no
 * settlement layer: a confirmed transaction there is final once the chain finalizes it, a few blocks later.
 */
const settlement = CHAIN_CONFIG.settlementLayer;

export const NETWORK_COPY: {
  readonly wrongNetwork: string;
  readonly wrongChainBody: string;
  readonly confirmed: string;
  readonly settlementPending: string;
  readonly settlementFinal: string;
} = CRYPTO_NETWORK
  ? {
      wrongNetwork: `Switch to ${CHAIN_CONFIG.name} to continue.`,
      wrongChainBody: `Rooq is running on ${CHAIN_CONFIG.name}.`,
      confirmed: `Confirmed on ${CHAIN_CONFIG.name}`,
      settlementPending: settlement ? `${settlement} settlement pending` : `Finalizing on ${CHAIN_CONFIG.name}`,
      settlementFinal: `Final on ${settlement ?? CHAIN_CONFIG.name}`,
    }
  : {
      wrongNetwork: copy.errors.wrongNetwork,
      wrongChainBody: copy.connect.wrongChainBody,
      confirmed: copy.activity.confirmed,
      settlementPending: copy.activity.l1Pending,
      settlementFinal: "Final on Ethereum",
    };

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"] as const;

/** How a crypto network build introduces itself in titles and share text. Null on Robinhood Chain and local builds. */
export const CRYPTO_SHARE: { readonly title: string; readonly description: string; readonly appDescription: string } | null = CRYPTO_NETWORK
  ? (() => {
      const [a, b, c] = CRYPTO_NETWORK.leadTickers;
      const more = PRIVATE_MARKET_BY_KEY.size - 3;
      const rest = more > 0 ? ` and ${COUNT_WORDS[more] ?? String(more)} more` : "";
      return {
        title: `Rooq | Private perps on ${CRYPTO_NETWORK.name}`,
        description: `Trade ${a}, ${b}, ${c}${rest} perps on ${CRYPTO_NETWORK.name}, priced from Hyperliquid's oracle, while your size, side and liquidation price stay out of public view. Testnet.`,
        appDescription: `Private crypto perps on ${CHAIN_CONFIG.name}, priced from Hyperliquid's oracle. Size, side and liquidation price stay out of public view.`,
      };
    })()
  : null;
