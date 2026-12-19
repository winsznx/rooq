import { BASE_SEPOLIA } from "@rooq/config";
import { Attribution } from "ox/erc8021";
import type { Hex } from "viem";
import { CHAIN_CONFIG } from "./env";

/** Chains whose indexers read ERC-8021 Builder Codes. Every other build's transactions stay exactly as they were. */
const BUILDER_CODE_CHAINS: ReadonlySet<number> = new Set([BASE_SEPOLIA.chainId]);

/** base.dev codes look like bc_a1b2c3d4. A comma would split one code into two in the ERC-8021 encoding. */
const BUILDER_CODE = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * The ERC-8021 suffix that attributes a transaction to Rooq's Base Builder Code. Undefined off Base or with no code. A
 * malformed code throws, and next.config.ts calls this at build time, so a typo fails the build instead of every send.
 */
export function builderDataSuffix(chainId: number, code: string | undefined): Hex | undefined {
  if (!BUILDER_CODE_CHAINS.has(chainId)) return undefined;
  const trimmed = code?.trim();
  if (!trimmed) return undefined;
  if (!BUILDER_CODE.test(trimmed)) throw new Error("NEXT_PUBLIC_BASE_BUILDER_CODE must be 1 to 32 letters, digits, _ or -");
  return Attribution.toDataSuffix({ codes: [trimmed] });
}

/**
 * Appended to every transaction the connected wallet sends from this build, on Base only. Passed per call: wagmi's
 * config-level dataSuffix isn't applied reliably to injected wallets (Base's Builder Code docs, wagmi#5248), and the
 * installed wagmi 2.19 has none.
 */
export const BUILDER_DATA_SUFFIX: Hex | undefined = builderDataSuffix(CHAIN_CONFIG.chainId, process.env.NEXT_PUBLIC_BASE_BUILDER_CODE);
