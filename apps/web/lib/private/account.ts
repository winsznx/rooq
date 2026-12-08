import { getAddress } from "viem";
import { createSiweMessage } from "viem/siwe";
import { CHAIN_CONFIG } from "@/lib/env";
import type { AccountDerivation } from "./deployment-pin";
import { PRIVATE_DEPLOYMENT_PIN } from "./config";

/** A pinned deployment keeps the derivation its accounts were opened with; anything unpinned (local) uses the latest. */
export const ACCOUNT_DERIVATION: AccountDerivation = PRIVATE_DEPLOYMENT_PIN?.accountDerivation ?? 2;

/** Fixed, so the same wallet always derives the same account. Changing a word changes every account, so don't. */
const ACCOUNT_MESSAGE_V1 = `Rooq private account

Signing this opens your private account on Rooq. It is free and sends no transaction.

Whoever has this signature controls your private account. Only sign this on Rooq.

Network: ${CHAIN_CONFIG.name} (chain ${CHAIN_CONFIG.chainId})
Version: 1`;

/** The host derivation 2 always names. */
const ROOQ_HOST = "rooq.trade";

/** The derivation accounts opened before the current one used, when the pin keeps one reachable. */
export const PREVIOUS_DERIVATION: AccountDerivation | null = PRIVATE_DEPLOYMENT_PIN?.previousDerivation ?? null;

/** The host this build's accounts sign for: the pinned one from derivation 3 on, rooq.trade before that. */
export const ACCOUNT_DOMAIN: string = PRIVATE_DEPLOYMENT_PIN?.accountDomain ?? ROOQ_HOST;

/**
 * Every field is frozen: the domain comes from the deployment pin, never the page, and the nonce and time never follow the
 * clock, so the same wallet always signs the same bytes. Versions 2 and 3 keep their exact wording so older accounts still
 * open; 4 says only what signing does, because scanners read "the key to your balance" as a drainer asking for access.
 */
function siweFields(host: string, derivation: 2 | 3 | 4) {
  if (derivation === 4) {
    return {
      domain: host,
      uri: `https://${host}`,
      version: "1",
      nonce: "rooqsignin4",
      issuedAt: new Date("2026-12-04T00:00:00.000Z"),
      statement: "Sign in to Rooq. This opens your private account on this device. It sends no transaction, moves no funds and approves no tokens.",
    } as const;
  }
  return {
    domain: host,
    uri: `https://${host}`,
    version: "1",
    nonce: "rooqprivateaccountv2",
    issuedAt: new Date("2026-11-17T00:00:00.000Z"),
    statement: `Open your Rooq private account. This signature is the key to your private balance: anyone who gets it can spend it. Only sign this on ${host}.`,
  } as const;
}

export function accountMessage(address: string, derivation: AccountDerivation = ACCOUNT_DERIVATION, domain: string = ACCOUNT_DOMAIN): string {
  if (derivation === 1) return ACCOUNT_MESSAGE_V1;
  const host = derivation === 2 ? ROOQ_HOST : domain;
  return createSiweMessage({ ...siweFields(host, derivation), address: getAddress(address), chainId: CHAIN_CONFIG.chainId });
}
