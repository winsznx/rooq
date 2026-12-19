import type { Disclosure } from "@rooq/private-sdk";
import type { Hex } from "viem";
import type { OperationKind, OperationStage, OperationStep } from "@/lib/operations";
import type { ChangeGate } from "./position-gate";
import type { NoteReceipt } from "./receipt";

/** Everything here crosses from the wallet worker to the page. No spending key, viewing key or seed appears in any of it. */

/** `no_wallet`: nothing connected. `sign`: this wallet needs to sign. `unlock`: remembered here, passkey or device key opens it. */
export type VaultStatus = "checking" | "no_wallet" | "sign" | "unlock" | "unlocked";

export interface RememberedInfo {
  readonly method: "passkey" | "device";
  readonly credentialId: string | null;
}

/** `previous` is an account opened with the pin's previous sign-in, kept reachable so its funds can move to the current one. */
export type AccountSource = "signature" | "passkey" | "remembered" | "previous";

export interface MarketView {
  readonly id: bigint;
  readonly label: string;
  readonly collateral: Hex;
  readonly feedId: Hex;
  readonly mark: bigint | null;
  readonly markFresh: boolean;
  readonly markAgeSeconds: number | null;
  readonly imrWad: bigint;
  readonly mmrWad: bigint;
  readonly penaltyBps: bigint;
  readonly scale: bigint;
  readonly takerFeeBps: bigint;
  readonly maxPairSize: bigint;
  /** Market cap on a maker's close spread: the worst spread a taker can be charged at close. Null where the deployment has none. */
  readonly maxCloseSpreadBps: bigint | null;
  readonly maxOiUsdWad: bigint;
  readonly maxFundingPerHourWad: bigint;
  readonly fundingIndex: bigint;
  readonly fundingLastEpoch: bigint;
  readonly fundingEpochs: number;
  /** Per second, signed: positive means longs pay. Null until a funding epoch has run. */
  readonly fundingPerSecondWad: bigint | null;
  readonly history: readonly PricePoint[];
}

export interface PricePoint {
  readonly time: number;
  readonly price: number;
}

export interface TokenInfo {
  readonly address: Hex;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
}

export interface TierView {
  readonly id: number;
  readonly imrWad: bigint;
  readonly mmrWad: bigint;
  readonly maxOiUsdWad: bigint;
  readonly takerFeeBps: bigint;
  readonly penaltyBps: bigint;
  readonly maxFundingPerHourWad: bigint;
  readonly maxPairSize: bigint;
  readonly minBond: bigint;
}

export interface CreateInfo {
  readonly module: Hex;
  readonly collateral: Hex;
  readonly tiers: readonly TierView[];
  readonly feeds: readonly { readonly id: Hex; readonly label: string; readonly approved: boolean; readonly taken: boolean }[];
}

export interface PoolView {
  readonly id: bigint;
  readonly token0: Hex;
  readonly token1: Hex;
  readonly feeBps: bigint;
  readonly seeded: boolean;
}

export interface BalanceView {
  readonly asset: Hex;
  /** Spendable now: unspent notes already in the tree. */
  readonly free: bigint;
  /** Notes created but not yet in the tree. */
  readonly arriving: bigint;
  /** Largest amount one proof can move (two notes of one address). */
  readonly largestSpendable: bigint;
  /** Largest single note in the tree: what a margin top-up, which spends one note, can add. */
  readonly largestNote: bigint;
  readonly noteCount: number;
}

export type LockRole = "taker" | "maker" | "swap" | "lp";

export type LockStatus = "queued" | "live" | "expired" | "matched" | "released";

export interface LockView {
  readonly id: Hex;
  readonly role: LockRole;
  readonly status: LockStatus;
  readonly asset: Hex;
  readonly amount: bigint;
  readonly expiry: bigint;
  readonly market: bigint;
  /** Role terms: taker side/size/limit, maker spread/max size/close spread, swap second pool/min out, LP side/min shares. */
  readonly isShort: boolean;
  readonly size: bigint;
  readonly limit: bigint;
  readonly spreadBps: bigint;
  readonly closeSpreadBps: bigint;
  readonly secondPool: bigint;
  readonly minOut: bigint;
}

export interface FundingEntry {
  readonly version: number;
  readonly takerPays: boolean;
  readonly owed: bigint;
  readonly paid: bigint;
  readonly shortfall: bigint;
}

export type PositionStatus = "open" | "closed" | "liquidated" | "forced";

export interface PositionView {
  readonly id: string;
  readonly side: "taker" | "maker";
  readonly status: PositionStatus;
  readonly market: bigint;
  readonly asset: Hex;
  readonly isShort: boolean;
  readonly size: bigint;
  readonly entry: bigint;
  readonly closeSpreadBps: bigint;
  readonly fundingIndex: bigint;
  readonly takerMargin: bigint;
  readonly makerMargin: bigint;
  /** Unpaid funding carried on the pair, and which side owes it. */
  readonly fundingDebt: bigint;
  readonly debtByTaker: boolean;
  readonly versions: number;
  readonly funding: readonly FundingEntry[];
  readonly exitMatureAt: bigint | null;
  /** What the owner may change now. Null when the market isn't listed. */
  readonly gate: ChangeGate | null;
  readonly outcome: { readonly payout: bigint | null; readonly mark: bigint | null; readonly mode: bigint | null; readonly block: bigint | null; readonly tx: Hex | null } | null;
}

export type ClaimStatus = "waiting" | "redeemable" | "redeemed" | "none";

export interface ClaimView {
  readonly id: Hex;
  readonly market: bigint;
  readonly asset: Hex;
  readonly amount: bigint;
  readonly status: ClaimStatus;
  readonly ratio: bigint | null;
}

export type LpStatus = "idle" | "removing" | "request_expired" | "removed";

export interface LpView {
  readonly id: Hex;
  readonly pool: bigint;
  readonly shares: bigint;
  readonly status: LpStatus;
  readonly expiry: bigint;
  /** While removing: the band (WAD, token1 base units per token0 base unit) the removal runs in. */
  readonly priceLo: bigint;
  readonly priceHi: bigint;
}

export type ActivityKind = "shield" | "unshield" | "transfer_in" | "open" | "update" | "close" | "liquidated" | "forced" | "swap" | "refund" | "lp_add" | "lp_remove" | "claim";

export interface ActivityEntry {
  readonly id: string;
  readonly icons: readonly OpIcon[];
  readonly kind: ActivityKind;
  /** On an opened position: whether this account took the trade or backed it as the maker. */
  readonly role?: "taker" | "maker";
  readonly title: string;
  readonly detail: string;
  readonly block: bigint | null;
  readonly tx: Hex | null;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  /** Openings of the private notes this entry created for the account, for a receipt anyone can check on chain. */
  readonly receipts: readonly NoteReceipt[];
  /** Set on an ended position this account took: the id a zero-knowledge trade receipt is proved for. */
  readonly tradeReceiptPosition?: string;
}

export interface SyncInfo {
  readonly syncedBlock: bigint | null;
  readonly head: bigint | null;
  readonly processed: number;
  readonly queueLength: number;
  readonly root: Hex | null;
  readonly updatedAt: number;
  readonly error: string | null;
}

export interface ServiceHealth {
  readonly readApi: boolean;
  readonly relayer: boolean;
  readonly rpc: boolean;
}

export interface PrivateView {
  /** False when this view holds only public data: no account is open. Private fields are then empty, never zero balances to show. */
  readonly unlocked: boolean;
  readonly sync: SyncInfo;
  readonly chainNow: bigint | null;
  readonly health: ServiceHealth;
  readonly tokens: readonly TokenInfo[];
  readonly markets: readonly MarketView[];
  readonly pools: readonly PoolView[];
  readonly create: CreateInfo | null;
  /** False until the chain scan for created markets and creation info has finished once. */
  readonly createdChecked: boolean;
  readonly exitBond: bigint;
  readonly pool: Hex;
  readonly relayerFee: readonly { readonly asset: Hex; readonly amount: bigint }[];
  readonly address: string;
  readonly balances: readonly BalanceView[];
  readonly locks: readonly LockView[];
  readonly positions: readonly PositionView[];
  readonly claims: readonly ClaimView[];
  readonly lp: readonly LpView[];
  readonly activity: readonly ActivityEntry[];
  /** The account is on an old deployment this build can only read. */
  readonly legacy: boolean;
}

export interface OpIcon {
  readonly asset?: Hex;
  readonly market?: bigint;
}

export interface PrivateOp {
  readonly id: string;
  readonly icons: readonly OpIcon[];
  readonly kind: OperationKind;
  readonly title: string;
  readonly href: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly stage: OperationStage;
  readonly steps: readonly OperationStep[];
  readonly quoteExpiresAt: number | null;
  readonly finalityNote: string | null;
  readonly message: string | null;
  readonly reason: string | null;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
  readonly dismissed: boolean;
  /** Set when the connected wallet must send the prepared call. Only the explicit emergency unshield uses this. */
  readonly walletCall: { readonly functionName: "spend"; readonly proof: Hex; readonly publicInputs: unknown } | null;
  /** An unshield the relayer couldn't take: the person may choose to pay gas from their own wallet. */
  readonly offerDirect: boolean;
}

export type Intent =
  | { t: "unshield"; asset: Hex; amount: bigint; recipient: Hex; fee: bigint; direct?: boolean }
  | { t: "transfer"; asset: Hex; amount: bigint; to: string; fee: bigint }
  | { t: "combine"; asset: Hex }
  | { t: "perpOpen"; market: bigint; isShort: boolean; size: bigint; margin: bigint; limit: bigint; expiry: bigint }
  | { t: "makerLock"; market: bigint; spreadBps: bigint; maxSize: bigint; closeSpreadBps: bigint; amount: bigint; expiry: bigint }
  | { t: "release"; lock: Hex }
  | { t: "swap"; pool: bigint; secondPool: bigint; assetIn: Hex; amountIn: bigint; minOut: bigint; expiry: bigint; estimatedOut: bigint }
  | { t: "lpAdd"; pool: bigint; amount0: bigint; amount1: bigint; priceLo: bigint; priceHi: bigint; expiry: bigint }
  | { t: "lpRequest"; claim: Hex; priceLo: bigint; priceHi: bigint; expiry: bigint }
  | { t: "lpRecover"; claim: Hex }
  | { t: "update"; position: string; add: bigint; remove: bigint; reduce: bigint }
  | { t: "close"; position: string }
  | { t: "exit"; position: string }
  | { t: "redeem"; claim: Hex };

export interface StartOp {
  readonly intent: Intent;
  readonly title: string;
  readonly href: string;
}

export interface PrepareShield {
  readonly inner: Hex;
  readonly depositIndex: number;
}

export type WorkerRequest =
  | { m: "wallet"; address: string | null }
  | { m: "signature"; address: string; signature: Hex; previous?: boolean }
  | { m: "signatures"; address: string; first: Hex; second: Hex; previous?: boolean }
  | { m: "prfSeed"; address: string; output: Uint8Array }
  | { m: "unlockRemembered"; address: string; output: Uint8Array | null }
  | { m: "rememberPasskey"; output: Uint8Array; credentialId: string }
  | { m: "rememberDevice" }
  | { m: "forgetRemembered" }
  | { m: "lock" }
  | { m: "prepareShield"; asset: Hex; amount: bigint }
  | { m: "shieldSent"; depositIndex: number; hash: Hex }
  | { m: "shieldFinished"; depositIndex: number }
  | { m: "start"; op: StartOp }
  | { m: "retryOp"; id: string }
  | { m: "readMark"; market: bigint }
  | { m: "readPoolOracle"; pool: bigint; market: bigint | null }
  | { m: "cancelOp"; id: string }
  | { m: "directOp"; id: string }
  | { m: "walletTxSent"; id: string; hash: Hex }
  | { m: "walletTxFailed"; id: string; reason: string; message: string }
  | { m: "dismissOp"; id: string }
  | { m: "syncNow" }
  | { m: "pageShown" }
  | { m: "scanCheck" }
  | { m: "tradeReceipt"; positionId: string; disclosure: Disclosure; competition: ReceiptCompetition | null };

/** A competition a trade receipt is made for: the proof is bound to its id and the entrant's handle, and to its window. */
export interface ReceiptCompetition {
  readonly id: string;
  readonly handle: string;
  /** First tree leaf of the competition window. */
  readonly minLeaf: number;
}

export type WorkerEvent =
  | { e: "status"; status: VaultStatus; remembered: RememberedInfo | null; source: AccountSource | null; verified: boolean }
  | { e: "view"; view: PrivateView }
  | { e: "ops"; ops: readonly PrivateOp[] }
  | { e: "offline"; code: string }
  /** While an open account reads the chain for the first time: entries read so far, of the total. */
  | { e: "progress"; loaded: number; total: number };
