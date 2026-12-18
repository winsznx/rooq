import { BASE_SEPOLIA } from "@rooq/config";
import { Attribution } from "ox/erc8021";
import { concat, type Hex } from "viem";
import type { Env } from "./config";

/** Chains whose indexers read ERC-8021 Builder Codes. Every other chain's calldata stays exactly as it was. */
const BUILDER_CODE_CHAINS: ReadonlySet<number> = new Set([BASE_SEPOLIA.chainId]);

/** base.dev codes look like bc_a1b2c3d4. A comma would split one code into two in the ERC-8021 encoding. */
const BUILDER_CODE = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * The ERC-8021 suffix that attributes a service's own transactions to Rooq's Base Builder Code (BASE_BUILDER_CODE). Contracts
 * ignore trailing calldata, so the suffix changes nothing on chain beyond 16 gas per non-zero byte. Undefined off Base or
 * with no code set.
 */
export function builderDataSuffix(chainId: number, env: Env = process.env): Hex | undefined {
  if (!BUILDER_CODE_CHAINS.has(chainId)) return undefined;
  const code = env.BASE_BUILDER_CODE?.trim();
  if (!code) return undefined;
  if (!BUILDER_CODE.test(code)) throw new Error("BASE_BUILDER_CODE must be 1 to 32 letters, digits, _ or -");
  return Attribution.toDataSuffix({ codes: [code] });
}

/** Calldata with the Builder Code suffix appended when there is one. */
export function withDataSuffix(data: Hex, suffix: Hex | undefined): Hex {
  return suffix ? concat([data, suffix]) : data;
}
