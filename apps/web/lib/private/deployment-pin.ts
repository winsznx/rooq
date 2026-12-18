import type { Address } from "viem";
import type { EnvironmentId } from "@rooq/config";

/**
 * 1 is the plain personal_sign text; 2 is a SIWE message for rooq.trade with a normalized signature (audit 26, 27); 3 is
 * the same SIWE message naming the host the site is served from (wallets warn on any other host, subdomains included);
 * 4 names the host too and words the statement as a plain sign-in. Security scanners read "this signature is the key to
 * your balance" as a drainer asking for access, so 4 says only what signing does and doesn't do.
 */
export type AccountDerivation = 1 | 2 | 3 | 4;

/** The record layout a deployment's circuits commit to. 1 is before M36; 2 adds pair timestamps, LP price bands and fee outputs. */
export type RecordVersion = 1 | 2;

/**
 * The private deployment this build talks to. The wallet approves and shields to `pool`, so it must never come from a
 * service: a read API that names another contract would receive the deposit (internal audit finding 2).
 */
export interface DeploymentPin {
  readonly chainId: number;
  readonly pool: Address;
  readonly spot: Address;
  readonly asset: Address;
  readonly deploymentId: bigint;
  /** Which account-derivation message this deployment's accounts were opened with (lib/private/account.ts). */
  readonly accountDerivation: AccountDerivation;
  /**
   * The host a derivation-3 message names: the host this deployment's site is served from. Fixed here rather than read
   * from the page, because a different host derives a different account.
   */
  readonly accountDomain?: string;
  /** The derivation this deployment used before `accountDerivation`, offered in the account sheet so older accounts stay reachable. */
  readonly previousDerivation?: AccountDerivation;
  /** Selects the record reader (`@rooq/private-sdk/legacy/v1` for 1). Never inferred by trial decoding. */
  readonly recordVersion: RecordVersion;
}

/** contracts/deployments/privacy-46630-v1.json, the first deployment (Nov 9). */
export const TESTNET_PRIVATE_DEPLOYMENT: DeploymentPin = {
  chainId: 46630,
  pool: "0x6b3dEA9d7C3FaCbFd8Eb78c101f0C0fF45648DF5",
  spot: "0x0F792918dC1949de932AC11446fba82beBa32404",
  asset: "0x7E955252E15c84f5768B83c41a71F9eba181802F",
  deploymentId: 68150433591535802731563366965268384349227101366554101n,
  accountDerivation: 1,
  recordVersion: 1,
};

/** contracts/deployments/privacy-46630.json, the M36 redeploy (Nov 18). */
export const TESTNET_PRIVATE_DEPLOYMENT_M36: DeploymentPin = {
  chainId: 46630,
  pool: "0x4285fb6228ddE782782086f241f8Aa89fDDFb364",
  spot: "0x46Ab17E4ce4065995a726441Ff9385EeE8606309",
  asset: "0x7E955252E15c84f5768B83c41a71F9eba181802F",
  deploymentId: 68150201130028574615962385428955034675092974102098788n,
  accountDerivation: 4,
  accountDomain: "rooq.trade",
  previousDerivation: 2,
  recordVersion: 2,
};

export const TESTNET_PINS = { current: TESTNET_PRIVATE_DEPLOYMENT, m36: TESTNET_PRIVATE_DEPLOYMENT_M36 } as const;

/** The one line the M36 deploy changes: "current" to "m36". */
export const ACTIVE_TESTNET_PIN: keyof typeof TESTNET_PINS = "m36";

/**
 * Elysium testnet (99801). Zero until the deploy: after the broadcast the lead copies pool, spot, asset (the Test USDC
 * MockERC20) and deploymentId from contracts/deployments/privacy-99801.json. While this is zero the app says Rooq isn't
 * deployed there yet and never reads a service, approves or shields.
 */
export const ELYSIUM_PRIVATE_DEPLOYMENT: DeploymentPin = {
  chainId: 99801,
  pool: "0xc6b6f70D313070D07d5858DD6DCD55920b8a0f1C",
  spot: "0x6538A197C8e652124670171B26caC25A1910e11F",
  asset: "0xcbC6BE549f982d22e9EDe1484b5A3d43372452Da",
  deploymentId: 145860459367690915072050103830040223526793022972497692n,
  // 3 since Dec 3: every deposit before then came from Rooq's own deployer, so no tester account moves.
  accountDerivation: 4,
  accountDomain: "elysium.rooq.trade",
  previousDerivation: 3,
  recordVersion: 2,
};

/** The same deploy's other modules, only so /inspect can name transactions sent to them. Zero entries aren't listed. */
export const ELYSIUM_MODULES: { readonly markets: Address; readonly oracle: Address } = {
  markets: "0x0ffE5889aC5f360546127bd3d86b445B40cBD0B6",
  oracle: "0x18743eC251Fd6850FCA0aAC52CF362E1057ed7F3",
};

/** contracts/deployments/privacy-97.json, BNB Chain testnet (Dec 3). */
export const BNB_PRIVATE_DEPLOYMENT: DeploymentPin = {
  chainId: 97,
  pool: "0x76CD5599233D90Bd83307eA43d4060e176e7A0b2",
  spot: "0xfBa4dabC4B447B252ec28619983050f79A64bd01",
  asset: "0xcbC6BE549f982d22e9EDe1484b5A3d43372452Da",
  deploymentId: 142443898841474843891528053930080548848436840472754n,
  accountDerivation: 4,
  accountDomain: "bnb.rooq.trade",
  previousDerivation: 3,
  recordVersion: 2,
};

/** The same deploy's other modules, only so /inspect can name transactions sent to them. */
export const BNB_MODULES: { readonly markets: Address; readonly oracle: Address } = {
  markets: "0x2ADC781f68c98e19a005C99d62f2c4620F48EE3A",
  oracle: "0x01b9a474797A81201FE16125c3b7cF7814f3089d",
};

/**
 * Base Sepolia (84532). Zero until the deploy: after the broadcast, copy pool, spot, asset (the Test USDC MockERC20) and
 * deploymentId from contracts/deployments/privacy-84532.json. While this is zero the app says Rooq isn't deployed there yet
 * and never reads a service, approves or shields. A new deployment, so no account predates derivation 4.
 */
export const BASE_PRIVATE_DEPLOYMENT: DeploymentPin = {
  chainId: 84532,
  pool: "0x442a16288D583cA5242b8b7e3Cf145846d27BC57",
  spot: "0xe26E800017072a0B856b7Ed66eb16941Ac05455C",
  asset: "0xcbC6BE549f982d22e9EDe1484b5A3d43372452Da",
  deploymentId: 123544045556789869305442826683560720727526748130360407n,
  accountDerivation: 4,
  accountDomain: "base.rooq.trade",
  recordVersion: 2,
};

/** The same deploy's other modules, from the same file, only so /inspect can name transactions sent to them. */
export const BASE_MODULES: { readonly markets: Address; readonly oracle: Address } = {
  markets: "0x9a31CeBb2bcbD9D2c091C70F2532C72396cB9dc6",
  oracle: "0xE64Bd4587B7a8e8b406542943281bA7F3a1c9e3C",
};

/** Which pin a build trusts. A local chain is redeployed on every start, so it has none. */
export function pinFor(env: EnvironmentId): DeploymentPin | null {
  if (env === "testnet") return TESTNET_PINS[ACTIVE_TESTNET_PIN];
  if (env === "elysium-testnet") return ELYSIUM_PRIVATE_DEPLOYMENT;
  if (env === "bnb-testnet") return BNB_PRIVATE_DEPLOYMENT;
  if (env === "base-sepolia") return BASE_PRIVATE_DEPLOYMENT;
  return null;
}

/** True until a pin names a real deployment. */
export const isPlaceholderPin = (pin: DeploymentPin): boolean => BigInt(pin.pool) === 0n || pin.deploymentId === 0n;

export interface AnnouncedDeployment {
  readonly pool: Address;
  readonly spot: Address | null;
  readonly asset: Address;
  readonly deploymentId: string;
}

const ADDRESS_MASK = (1n << 160n) - 1n;

/** ShieldedPool's constructor sets deploymentId = (chainid << 160) | address(this). */
export const deploymentIdOf = (chainId: number, pool: Address): bigint => (BigInt(chainId) << 160n) | BigInt(pool);

const same = (a: string | null, b: string): boolean => a !== null && /^0x[0-9a-fA-F]{40}$/.test(a) && a.toLowerCase() === b.toLowerCase();

/**
 * Which field of the read API's deployment disagrees with the pin, or null when it matches. Without a pin (a local
 * chain, redeployed on every start) it still requires the id to belong to the announced pool.
 */
export function deploymentMismatch(announced: AnnouncedDeployment, pin: DeploymentPin | null, chainId: number): string | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(announced.pool)) return "pool";
  if (!/^\d{1,80}$/.test(announced.deploymentId)) return "deploymentId";
  const id = BigInt(announced.deploymentId);
  if ((id & ADDRESS_MASK) !== BigInt(announced.pool)) return "deploymentId";
  if (!pin) return null;
  if (pin.chainId !== chainId || id !== deploymentIdOf(chainId, announced.pool)) return "chain";
  if (!same(announced.pool, pin.pool)) return "pool";
  if (id !== pin.deploymentId) return "deploymentId";
  if (!same(announced.spot, pin.spot)) return "spot";
  if (!same(announced.asset, pin.asset)) return "asset";
  return null;
}

/** The sync error a mismatching deployment raises. Every private action, shielding included, waits on a clean sync. */
export const DEPLOYMENT_MISMATCH = "DEPLOYMENT_MISMATCH";

/** The sync error a placeholder pin raises before any service is asked. */
export const NOT_DEPLOYED = "NOT_DEPLOYED";
