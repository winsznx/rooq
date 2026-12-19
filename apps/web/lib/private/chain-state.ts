import type { MerkleTree, Point, ShieldedDeposit } from "@rooq/private-sdk";
import { createPublicClient, erc20Abi, http, keccak256, parseAbi, parseAbiItem, toBytes, type Address, type Hex, type PublicClient } from "viem";
import { PRIVATE_CHAIN_ID, PRIVATE_DEPLOYMENT_PIN, PRIVATE_NOT_DEPLOYED, PRIVATE_READ_URL, PRIVATE_RECORD_VERSION, PRIVATE_RELAYER_URL, PRIVATE_RPC_URL } from "./config";
import { DEPLOYMENT_MISMATCH, deploymentMismatch, NOT_DEPLOYED } from "./deployment-pin";
import { FoldedRatios, type FoldedReader } from "./folded-ratios";
import { checkRows, highestPending, rootOnChain } from "./anchor";
import { pageEach, type PageReader } from "./paging";
import { CHAIN_CACHE_SCHEMA, cacheKey, dropSnapshot, loadSnapshot, progressMark, saveSnapshot, uniqueByLeaf, type ChainSnapshot } from "./chain-cache";
import { oneAtATime } from "./serial";
import { MARKETS_ABI } from "./chain-state-abi";
import { FIXTURE_DISPLAY, keyForMarket } from "./markets";
import type { CreateInfo, MarketView, PoolView, PricePoint, TokenInfo } from "./types";

export const POOL_EVENTS = parseAbi([
  "event NullifiersSpent(bytes32[2] nullifiers)",
  "event RecordsConsumed(bytes32[] nullifiers)",
  "event ExitRequested(bytes32 indexed nullifier, address indexed requester, uint256 matureAt)",
  "event PairClosed(uint256 indexed market, bytes32 nullifier, uint256 mode, uint256 mark)",
  "event PairLiquidated(uint256 indexed market, bytes32 nullifier, uint256 mark)",
  "event Unshielded(address indexed asset, address indexed recipient, uint256 amount, address relayer, uint256 fee)",
]);
/** v2 deployments only: the market struct gained `maxCloseSpreadBps`, and shield refuses a reused deposit opening. */
const POOL_READS_V2 = parseAbi([
  "struct Market { address asset; bytes32 feedId; uint256 scale; uint256 imrWad; uint256 mmrWad; uint256 penaltyBps; uint256 maxFundingPerHourWad; uint256 takerFeeBps; uint256 maxOiUsdWad; uint256 maxPairSize; uint256 maxCloseSpreadBps; }",
  "function market(uint256 id) view returns (Market)",
  "function usedInner(bytes32 inner) view returns (bool)",
]);
/** Multicall3 at its standard address, deployed on Robinhood Chain, BNB Chain, Elysium and Base Sepolia testnets. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
/** Calldata per multicall request; 256 folded reads fit in one. */
const MULTICALL_BYTES = 32_768;
const FOLDED_ABI = parseAbi(["function foldedRatioPlusOne(bytes32) view returns (uint256)", "function oiDelta(uint256 id, uint256 i) view returns (bytes32)"]);
const POOL_READS = parseAbi([
  "function marketsModule() view returns (address)",
  "function rootSeqOf(bytes32 root) view returns (uint256)",
  "function queueLength() view returns (uint256)",
  "function oracle() view returns (address)",
  "function coordinatorX() view returns (uint256)",
  "function coordinatorY() view returns (uint256)",
  "function riskAX() view returns (uint256)",
  "function riskAY() view returns (uint256)",
  "function riskBX() view returns (uint256)",
  "function riskBY() view returns (uint256)",
  "struct Market { address asset; bytes32 feedId; uint256 scale; uint256 imrWad; uint256 mmrWad; uint256 penaltyBps; uint256 maxFundingPerHourWad; uint256 takerFeeBps; uint256 maxOiUsdWad; uint256 maxPairSize; }",
  "struct FundingState { uint256 index; uint256 lastEpoch; bytes32 head; uint256 consumed; }",
  "function market(uint256 id) view returns (Market)",
  "function funding(uint256 id) view returns (FundingState)",
]);
const ORACLE_READS = parseAbi([
  "function isApproved(bytes32 feedId) view returns (bool)",
  "function getPrice(bytes32 feedId) view returns (uint256 priceWad, uint256 updatedAt, bool fresh)",
  "function feedConfig(bytes32 feedId) view returns (address aggregator)",
]);
/** The leading fields of PrivateSpot's `Pool`, the same in v1 and v2. */
const SPOT_READS = parseAbi([
  "struct PoolHead { address token0; address token1; uint256 feeBps; }",
  "function pool(uint256 id) view returns (PoolHead)",
]);
const FEED_ABI = parseAbi(["function decimals() view returns (uint8)"]);
const ANSWER_EVENT = parseAbiItem("event AnswerUpdated(int256 indexed current, uint256 indexed roundId, uint256 updatedAt)");
const FUNDING_INDEX_ZERO = 1n << 128n;
const CREATED_EVENT = parseAbiItem("event MarketCreated(uint256 indexed market, address indexed creator, bytes32 feedId, uint256 tier, uint256 maxOiUsdWad, uint256 bond)");
/** Feeds this deployment's script approves for permissionless markets. Names are hashed on the oracle. */
const CREATABLE_FEEDS = (process.env.NEXT_PUBLIC_PRIVATE_CREATABLE_FEEDS ?? "ROOQ:private-v1:CREATABLE/USD").split(",").filter(Boolean);


export interface RecordRow {
  readonly leafIndex: number;
  readonly kind: number;
  readonly commitment: bigint;
  readonly ciphertext: readonly bigint[];
  readonly block: bigint;
}

export interface FundingEpoch {
  readonly index: bigint;
  readonly mark: bigint;
  readonly block: bigint;
  readonly asOf: number;
  readonly dt: bigint;
}

export interface Deployment {
  readonly id: bigint;
  readonly pool: Address;
  readonly spot: Address | null;
  readonly asset: Address;
  readonly feeTo: { readonly auth: bigint; readonly pk: Point };
  readonly exitBond: bigint;
  readonly startBlock: bigint;
}

export interface Spent {
  readonly block: bigint;
  readonly tx: Hex;
}

export interface PairEnd extends Spent {
  readonly kind: "closed" | "liquidated";
  readonly mark: bigint;
  readonly mode: bigint | null;
}

export interface Unshield extends Spent {
  readonly asset: Hex;
  readonly recipient: Hex;
  readonly amount: bigint;
}

/** A market's oracle price as the contract reads it. `price` and `updatedAt` are 0 when the oracle has no valid answer. */
export interface MarketFeed {
  readonly collateral: Address;
  readonly price: bigint;
  readonly updatedAt: bigint;
  readonly fresh: boolean;
}

/** What the LP price check needs, all read from the chain. */
export interface PoolOracle {
  readonly token0: Address;
  readonly token1: Address;
  readonly feeBps: bigint;
  /** Null when no market prices this pool's token. */
  readonly feed: MarketFeed | null;
}

export class ServiceDown extends Error {
  constructor(readonly service: "read" | "relayer" | "rpc", readonly detail: string) {
    super(`${service}: ${detail}`);
  }
}

/** Blocks per log request. Robinhood Chain makes about 500,000 blocks a day, so small ranges make the first load slow. */
const LOG_SPAN = 500_000n;
const MIN_LOG_SPAN = 2_000n;
/** The chart needs about a day of oracle updates, not every update since deployment. */
const PRICE_LOOKBACK_BLOCKS = 600_000n;
const RPC_SOURCE = "rpc";
/** The read API served a root, record, deposit or queue entry the chain doesn't have. */
export const CHAIN_MISMATCH = "CHAIN_MISMATCH";

/**
 * Reads logs from `from` to `head` in large ranges, halving a range the RPC refuses. Returns the next block to read.
 * Logs are applied one whole range at a time, so a failure never leaves a range half read.
 */
async function scanLogs(from: bigint, head: bigint, read: (fromBlock: bigint, toBlock: bigint) => Promise<void>): Promise<bigint> {
  let span = LOG_SPAN;
  let next = from;
  while (next <= head) {
    const to = next + span - 1n > head ? head : next + span - 1n;
    try {
      await read(next, to);
    } catch (error) {
      if (span <= MIN_LOG_SPAN) throw error;
      span /= 2n;
      continue;
    }
    next = to + 1n;
  }
  return next;
}

export interface OperatorKeys {
  readonly coordinator: Point;
  readonly riskKeys: readonly [Point, Point];
}

async function fetchJson<T>(service: "read" | "relayer", url: string, init?: RequestInit, timeoutMs = 8_000): Promise<T> {
  // The timeout covers the body too: a slow download fails here as the service being down, never as a broken wallet.
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) throw new ServiceDown(service, `${res.status} ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  } catch (error) {
    if (error instanceof ServiceDown) throw error;
    throw new ServiceDown(service, error instanceof Error ? error.message : "unreachable");
  }
}

const readJson = <T>(path: string, timeoutMs?: number): Promise<T> => fetchJson<T>("read", `${PRIVATE_READ_URL}${path}`, undefined, timeoutMs);

/** The first snapshot carries every log since deployment, so a phone on a slow connection needs far longer than a routine poll. */
const FIRST_SNAPSHOT_TIMEOUT_MS = 30_000;

/** A zero pin can't check what the read API names, so no service is asked anything until the pin is filled. */
function assertDeployed(): void {
  if (PRIVATE_NOT_DEPLOYED) throw new ServiceDown("read", NOT_DEPLOYED);
}

/**
 * Pages cover only the newest records now (finished history comes in shared blocks), at most one block's worth. A record
 * is about 1.7 KB, so 256 is about 430 KB before compression and roughly half that on the wire.
 */
const PAGE_LIMIT = 256;
const PAGE_TIMEOUT_MS = 20_000;

/** How often the chain data on this device is rewritten at most, while it keeps moving. */
const SAVE_EVERY_MS = 15_000;

/** Funding epochs per request. Asked for compact (about 150 bytes each, no ciphertext), so 256 is about 40 KB. */
const FUNDING_PAGE = 256;
/** Markets read at once, so a first load doesn't ask a slow connection for every market's history in parallel. */
const FUNDING_PARALLEL = 4;

async function inBatches<T>(items: readonly T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(run));
}

/** Must match CHUNK_SIZE in the read API (apps/private-services/src/lib/history-chunks.ts). */
const HISTORY_CHUNK = 1024;
const HISTORY_PARALLEL = 4;
const HISTORY_TIMEOUT_MS = 30_000;

/** Served through the site's own path when it has one, so blocks come from the CDN near the visitor; else from the read API. */
function historyUrl(kind: string, chunk: number, reorgs: number): string {
  const site = typeof self !== "undefined" && "location" in self && /^https?:/.test(self.location.origin) ? self.location.origin : null;
  return site ? `${site}/_history/${kind}/${chunk}?r=${reorgs}` : `${PRIVATE_READ_URL}/v1/history/${kind}/${chunk}?r=${reorgs}`;
}

/** Fetches blocks [from's block, full) a few at a time and returns the unbroken run from the start; stops at the first gap. */
async function fetchChunks<T>(kind: string, from: number, full: number, reorgs: number): Promise<{ chunk: number; body: T }[]> {
  const out: { chunk: number; body: T }[] = [];
  for (let c = Math.floor(from / HISTORY_CHUNK); c < full; c += HISTORY_PARALLEL) {
    const batch = Array.from({ length: Math.min(HISTORY_PARALLEL, full - c) }, (_, i) => c + i);
    const got = await Promise.all(batch.map(async (chunk) => {
      try {
        const res = await fetch(historyUrl(kind, chunk, reorgs), { signal: AbortSignal.timeout(HISTORY_TIMEOUT_MS) });
        return res.ok ? { chunk, body: (await res.json()) as T } : null;
      } catch (error) {
        console.warn("rooq: history block not loaded, paging instead", kind, chunk, error);
        return null;
      }
    }));
    for (const g of got) {
      if (!g) return out;
      out.push(g);
    }
  }
  return out;
}

const readPage = <T>(path: string): PageReader<T> => (from) => readJson<{ items: T[]; nextFrom: number | null }>(`${path}?from=${from}&limit=${PAGE_LIMIT}`, PAGE_TIMEOUT_MS);

/**
 * Public chain data as this wallet sees it. Every lookup is a paged read of everything, so neither the read API nor the
 * RPC learns which leaf, nullifier or exit this wallet cares about. Spent status, exits and prices come from the read
 * API's `/v1/public`, which serves every visitor the same public log data in one request; the chain's own logs are the
 * fallback when it can't answer. Asking the read API by nullifier would hand it the wallet's nullifiers, so nothing does.
 */

interface PublicSnapshot {
  readonly head: string;
  readonly headTime: string | null;
  readonly nextFrom: string;
  readonly tokens: readonly { address: Address; symbol: string; name: string; decimals: number }[];
  readonly spent: readonly { nullifier: Hex; block: string; tx: Hex }[];
  readonly exits: readonly { nullifier: Hex; matureAt: string }[];
  readonly ends: readonly { nullifier: Hex; kind: "closed" | "liquidated"; mark: string; mode: string | null; block: string; tx: Hex }[];
  readonly unshields: readonly { asset: Hex; recipient: Hex; amount: string; block: string; tx: Hex }[];
  readonly prices: Readonly<Record<string, readonly PricePoint[]>>;
}

const PRICE_POINTS_KEPT = 2_000;
/** Tiers and creatable feeds change only by governance, so they're read at most this often. */
const CREATE_INFO_MS = 60_000;
export class ChainState {
  deployment: Deployment | null = null;
  tokens = new Map<string, TokenInfo>();
  pools: PoolView[] = [];
  markets: MarketView[] = [];
  create: CreateInfo | null = null;
  private marketsFrom: bigint | null = null;
  private createdMarkets: { id: bigint; feedId: Hex }[] = [];
  /** Markets found by the chain scan, read once each and merged into every market list built after. */
  private createdViews = new Map<bigint, MarketView>();
  /** The chain scan for created markets runs beside the sync, never in front of the first paint. */
  private createdRun: Promise<void> | null = null;
  /** True once that scan has settled, so a missing created market or creation info means absent, not unread. */
  createdChecked = false;
  relayerFees: { asset: Hex; amount: bigint }[] = [];
  relayerFeeAddress: { auth: bigint; pk: Point } | null = null;
  records: RecordRow[] = [];
  deposits: (ShieldedDeposit & { block: bigint })[] = [];
  private treeState: MerkleTree | null = null;
  /** Built on first account sync: the tree hashes its empty levels, which needs the proving engine loaded. */
  get tree(): MerkleTree {
    if (!this.treeState) throw new Error("note tree used before the account synced");
    return this.treeState;
  }
  processed = 0;
  queueLength = 0;
  root: Hex | null = null;
  syncedBlock: bigint | null = null;
  head: bigint | null = null;
  chainNow: bigint | null = null;
  spent = new Map<string, Spent>();
  exits = new Map<string, bigint>();
  ends = new Map<string, PairEnd>();
  unshields: Unshield[] = [];
  funding = new Map<bigint, FundingEpoch[]>();
  private recordsFrom = 0;
  private depositsFrom = 0;
  private logsFrom: bigint | null = null;
  private reorgsSeen: number | null = null;
  private readonly client: PublicClient = createPublicClient({ transport: http(PRIVATE_RPC_URL, { timeout: 8_000, retryCount: 1 }) });
  /** Same RPC, with calls sent as JSON-RPC batches, for reads that cover every market or every delta. */
  private readonly batchClient: PublicClient = createPublicClient({ transport: http(PRIVATE_RPC_URL, { timeout: 15_000, retryCount: 1, batch: { batchSize: 64 } }) });
  private readonly folded = new FoldedRatios();
  /** Market config is fixed at creation, so each cap is read once. */
  private readonly closeSpreadCaps = new Map<bigint, bigint>();
  private blockTimes = new Map<bigint, bigint>();
  relayerDown = false;
  private priceLogs = new Map<bigint, { from: bigint; points: PricePoint[] }>();
  private pricesSince = 0;
  private publicLoaded = false;
  private createLoadedAt = 0;
  /** What anchor() has already tied to the chain. */
  private anchoredRoot: Hex | null = null;
  /** The stored data is read once, right after the deployment is confirmed and before anything is downloaded. */
  private restoreTried = false;
  /** Tree layers from storage, rebuilt into the tree when the first account sync needs it. */
  private pendingLayers: readonly (readonly bigint[])[] | null = null;
  /** False once the read API answered /v1/funding with 404 (an older release), so funding is read market by market. */
  private allFundingRoute = true;
  /** Leaf blocks fetched ahead of the tree build, consumed by syncTree. */
  private leafChunks: { from: number; leaves: Hex[] }[] = [];
  private savedMark = "";
  private savedAt = 0;
  private saving: Promise<void> | null = null;
  private recordsChecked = 0;
  private depositsChecked = 0;
  private queueSeen = 0;

  /** One read-API request for the public data a page needs. False when the API can't answer, so the caller reads the chain. */
  private async loadPublic(): Promise<boolean> {
    let p: PublicSnapshot;
    try {
      p = await readJson<PublicSnapshot>(`/v1/public?from=${this.logsFrom ?? 0n}&pricesSince=${this.pricesSince}`, this.logsFrom === null ? FIRST_SNAPSHOT_TIMEOUT_MS : undefined);
    } catch (error) {
      if (!(error instanceof ServiceDown)) throw error;
      this.publicLoaded = false;
      return false;
    }
    // A read API that is still catching up after a restart has no block time yet: report it, so the caller reads the head from chain.
    if (p.headTime === null) {
      this.publicLoaded = false;
      return false;
    }
    this.head = BigInt(p.head);
    this.chainNow = BigInt(p.headTime);
    for (const t of p.tokens) {
      if (this.tokens.has(t.address.toLowerCase())) continue;
      const shown = FIXTURE_DISPLAY[t.symbol];
      this.tokens.set(t.address.toLowerCase(), { address: t.address, decimals: t.decimals, symbol: shown?.symbol ?? t.symbol, name: shown?.name ?? t.name });
    }
    for (const e of p.spent) this.spent.set(e.nullifier.toLowerCase(), { block: BigInt(e.block), tx: e.tx });
    for (const e of p.exits) this.exits.set(e.nullifier.toLowerCase(), BigInt(e.matureAt));
    for (const e of p.ends) this.ends.set(e.nullifier.toLowerCase(), { block: BigInt(e.block), tx: e.tx, kind: e.kind, mark: BigInt(e.mark), mode: e.mode === null ? null : BigInt(e.mode) });
    for (const e of p.unshields) this.unshields.push({ block: BigInt(e.block), tx: e.tx, asset: e.asset, recipient: e.recipient, amount: BigInt(e.amount) });
    for (const [id, points] of Object.entries(p.prices)) {
      const row = this.priceLogs.get(BigInt(id)) ?? { from: 0n, points: [] };
      row.points.push(...points);
      if (row.points.length > PRICE_POINTS_KEPT) row.points.splice(0, row.points.length - PRICE_POINTS_KEPT);
      this.priceLogs.set(BigInt(id), row);
      const last = points.at(-1);
      if (last && last.time > this.pricesSince) this.pricesSince = last.time;
    }
    this.logsFrom = BigInt(p.nextFrom);
    this.publicLoaded = true;
    return true;
  }

  private reset(): void {
    this.leafChunks = [];
    if (this.deployment) void dropSnapshot(this.cacheKeyNow());
    this.pendingLayers = null;
    this.savedMark = "";
    this.records = [];
    this.deposits = [];
    this.treeState = null;
    this.recordsFrom = 0;
    this.depositsFrom = 0;
    this.logsFrom = null;
    this.marketsFrom = null;
    this.createdMarkets = [];
    this.createdViews.clear();
    this.createdChecked = false;
    this.spent.clear();
    this.exits.clear();
    this.ends.clear();
    this.unshields = [];
    this.funding.clear();
    this.folded.clear();
    this.anchoredRoot = null;
    this.recordsChecked = 0;
    this.depositsChecked = 0;
    this.queueSeen = 0;
  }

  /**
   * The tree, records and deposits come from the read API, which also served the root they were checked against. This
   * checks the root with the pool contract, every record and deposit against the tree's leaf at its index, and that
   * entries not in the tree yet exist in the on-chain queue. The spent, exit and end maps aren't checked here.
   */
  private async anchor(): Promise<void> {
    const pool = this.deployment!.pool;
    const root = this.root!;
    const client = this.client;
    try {
      if (root !== this.anchoredRoot) {
        const known = await rootOnChain(() => client.readContract({ address: pool, abi: POOL_READS, functionName: "rootSeqOf", args: [root] }));
        if (!known) throw new ServiceDown("read", CHAIN_MISMATCH);
        this.anchoredRoot = root;
      }
      const pending = Math.max(highestPending(this.records, this.tree.size), highestPending(this.deposits, this.tree.size));
      if (pending >= this.queueSeen) {
        this.queueSeen = Number(await client.readContract({ address: pool, abi: POOL_READS, functionName: "queueLength" }));
        if (pending >= this.queueSeen) throw new ServiceDown("read", CHAIN_MISMATCH);
      }
    } catch (error) {
      if (error instanceof ServiceDown) {
        this.reset();
        throw error;
      }
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "root check unavailable");
    }
    const noteCommitment = PRIVATE_RECORD_VERSION === 1 ? (await import("@rooq/private-sdk/legacy/v1")).noteCommitmentV1 : (await import("@rooq/private-sdk")).noteCommitment;
    const id = this.deployment!.id;
    const records = checkRows(this.records, this.recordsChecked, this.tree, (r) => r.commitment);
    const deposits = checkRows(this.deposits, this.depositsChecked, this.tree, (d) => noteCommitment(id, d.asset, d.amount, d.inner));
    if (records.bad || deposits.bad) {
      this.reset();
      throw new ServiceDown("read", CHAIN_MISMATCH);
    }
    this.recordsChecked = records.next;
    this.depositsChecked = deposits.next;
    this.processed = this.tree.size;
  }

  private async loadDeployment(): Promise<void> {
    const d = await readJson<{
      pool: Address; asset: Address; spot: Address | null; deploymentId: string; startBlock: string; exitBond: string;
      feeTo: { auth: string; pk: { x: string; y: string } };
      spotTokens: Address[];
    }>("/v1/deployment");
    const wrong = deploymentMismatch(d, PRIVATE_DEPLOYMENT_PIN, PRIVATE_CHAIN_ID);
    if (wrong !== null) {
      console.error(`rooq: read API named a different ${wrong} than this build trusts`, d);
      throw new ServiceDown("read", DEPLOYMENT_MISMATCH);
    }
    if (this.deployment && this.deployment.id !== BigInt(d.deploymentId)) this.reset();
    const point = (p: { x: string; y: string }): Point => ({ x: BigInt(p.x), y: BigInt(p.y) });
    this.deployment = {
      id: BigInt(d.deploymentId), pool: d.pool, spot: d.spot, asset: d.asset,
      feeTo: { auth: BigInt(d.feeTo.auth), pk: point(d.feeTo.pk) }, exitBond: BigInt(d.exitBond), startBlock: BigInt(d.startBlock),
    };
    await this.loadTokens([d.asset, ...d.spotTokens]);
    if (!this.restoreTried) {
      this.restoreTried = true;
      await this.restore();
    }
  }

  /**
   * Finished history comes in shared blocks of HISTORY_CHUNK leaf indices, fetched a few at a time, so a first visit asks
   * for a handful of files instead of a hundred small pages. Every wallet fetches the same blocks. Each kind stops at its
   * first block that isn't served (not final yet, a reorg, an old read API) and pages the rest as before; everything
   * applied here is checked against the tree root on chain by the anchor check, like any other read.
   */
  private async loadHistory(reorgs: number, processed: number): Promise<void> {
    const full = Math.floor(processed / HISTORY_CHUNK);
    const treeSize = this.treeState?.size ?? this.pendingLayers?.[0]?.length ?? 0;
    const [records, deposits, leaves] = await Promise.all([
      fetchChunks<{ items: { leafIndex: number; kind: number; commitment: Hex; ciphertext: Hex[]; block: string }[] }>("records", this.recordsFrom, full, reorgs),
      fetchChunks<{ items: { leafIndex: number; asset: Hex; amount: string; inner: Hex; block: string }[] }>("deposits", this.depositsFrom, full, reorgs),
      fetchChunks<{ from: number; leaves: Hex[] }>("leaves", treeSize, full, reorgs),
    ]);
    for (const { chunk, body } of records) {
      for (const r of body.items) if (r.leafIndex >= this.recordsFrom) this.records.push({ leafIndex: r.leafIndex, kind: r.kind, commitment: BigInt(r.commitment), ciphertext: r.ciphertext.map(BigInt), block: BigInt(r.block) });
      this.recordsFrom = Math.max(this.recordsFrom, (chunk + 1) * HISTORY_CHUNK);
    }
    for (const { chunk, body } of deposits) {
      for (const d of body.items) if (d.leafIndex >= this.depositsFrom) this.deposits.push({ leafIndex: d.leafIndex, asset: BigInt(d.asset), amount: BigInt(d.amount), inner: BigInt(d.inner), block: BigInt(d.block) });
      this.depositsFrom = Math.max(this.depositsFrom, (chunk + 1) * HISTORY_CHUNK);
    }
    this.leafChunks = leaves.map((l) => ({ from: l.body.from, leaves: l.body.leaves }));
  }

  private cacheKeyNow(): string {
    return cacheKey(PRIVATE_CHAIN_ID, this.deployment!.id, PRIVATE_RECORD_VERSION);
  }

  /**
   * Picks up where an earlier visit stopped. Nothing restored is trusted yet: the anchor check that follows every sync
   * re-checks the tree root on chain and every record and deposit against its leaf, the same as for a fresh download.
   */
  private async restore(): Promise<void> {
    if (this.records.length > 0 || this.logsFrom !== null || this.funding.size > 0) return;
    const s = await loadSnapshot(this.cacheKeyNow());
    if (!s) return;
    this.records = uniqueByLeaf(s.records);
    this.recordsFrom = s.recordsFrom;
    this.deposits = uniqueByLeaf(s.deposits);
    this.depositsFrom = s.depositsFrom;
    this.pendingLayers = s.treeLayers;
    this.logsFrom = s.logsFrom;
    this.spent = new Map(s.spent);
    this.exits = new Map(s.exits);
    this.ends = new Map(s.ends);
    this.unshields = [...s.unshields];
    this.funding = new Map([...s.funding].map(([market, epochs]) => [market, [...epochs]]));
    this.folded.importState(s.folded);
    this.reorgsSeen = s.reorgs;
    this.anchoredRoot = null;
    this.recordsChecked = 0;
    this.depositsChecked = 0;
    this.savedMark = this.progress();
  }

  private progress(): string {
    let epochs = 0;
    for (const e of this.funding.values()) epochs += e.length;
    return progressMark([this.recordsFrom, this.depositsFrom, this.treeState?.size ?? this.pendingLayers?.[0]?.length ?? null, this.logsFrom, epochs, this.folded.exportState().ratios.size]);
  }

  /** Stores the data after a sync that passed its checks, at most every SAVE_EVERY_MS and only when it has moved on. */
  private persist(): void {
    if (!this.deployment || this.saving) return;
    const mark = this.progress();
    if (mark === this.savedMark || Date.now() - this.savedAt < SAVE_EVERY_MS) return;
    const snapshot: ChainSnapshot = {
      schema: CHAIN_CACHE_SCHEMA, key: this.cacheKeyNow(), reorgs: this.reorgsSeen,
      records: this.records, recordsFrom: this.recordsFrom, deposits: this.deposits, depositsFrom: this.depositsFrom,
      treeLayers: this.treeState ? this.treeState.exportLayers() : this.pendingLayers,
      logsFrom: this.logsFrom, spent: this.spent, exits: this.exits, ends: this.ends, unshields: this.unshields, funding: this.funding,
      folded: this.folded.exportState(),
    };
    this.saving = saveSnapshot(snapshot).finally(() => {
      this.saving = null;
      this.savedMark = mark;
      this.savedAt = Date.now();
    });
  }

  /** Operator keys rotate on chain, so every proof reads them here and nothing keeps a copy (D-24). */
  async readOperatorKeys(): Promise<OperatorKeys> {
    const { client, deployment } = this;
    const read = (functionName: "coordinatorX" | "coordinatorY" | "riskAX" | "riskAY" | "riskBX" | "riskBY") => client.readContract({ address: deployment!.pool, abi: POOL_READS, functionName });
    const [cx, cy, ax, ay, bx, by] = await Promise.all([read("coordinatorX"), read("coordinatorY"), read("riskAX"), read("riskAY"), read("riskBX"), read("riskBY")]).catch((error: unknown) => {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "operator keys unavailable");
    });
    return { coordinator: { x: cx, y: cy }, riskKeys: [{ x: ax, y: ay }, { x: bx, y: by }] };
  }

  /**
   * A market's collateral and oracle price, with the feed id read from the market itself: the read API names neither,
   * so a wrong feed there can't change what a price check compares against. Null for a market that doesn't exist.
   */
  private async marketFeed(market: bigint): Promise<MarketFeed | null> {
    const { client, deployment } = this;
    if (!deployment) throw new ServiceDown(RPC_SOURCE, "deployment not loaded");
    const m = await client.readContract({ address: deployment.pool, abi: POOL_READS, functionName: "market", args: [market] });
    if (BigInt(m.feedId) === 0n) return null;
    const oracle = await client.readContract({ address: deployment.pool, abi: POOL_READS, functionName: "oracle" });
    const [price, updatedAt, fresh] = await client.readContract({ address: oracle, abi: ORACLE_READS, functionName: "getPrice", args: [m.feedId] });
    return { collateral: m.asset, price, updatedAt, fresh };
  }

  /** The price the contract would use right now, for checking an order at the moment it's placed. Null when the feed is stale. */
  async readMark(market: bigint): Promise<bigint | null> {
    const feed = await this.marketFeed(market);
    return feed?.fresh ? feed.price : null;
  }

  /**
   * The pool's tokens and fee and, when `market` prices its token, that market's oracle price. The LP range is built from
   * the fee and checked against the price, so both come from the chain rather than the read API.
   */
  async readPoolOracle(pool: bigint, market: bigint | null): Promise<PoolOracle> {
    const spot = this.deployment?.spot;
    if (!spot) throw new ServiceDown(RPC_SOURCE, "no private spot deployment");
    try {
      const [p, feed] = await Promise.all([
        this.client.readContract({ address: spot, abi: SPOT_READS, functionName: "pool", args: [pool] }),
        market === null ? null : this.marketFeed(market),
      ]);
      return { token0: p.token0, token1: p.token1, feeBps: p.feeBps, feed };
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "pool price check unavailable");
    }
  }

  /**
   * The latest block's time, read just before proving. Locks and pair updates stamp it as `asOf`, which the contract
   * bounds to the last two minutes, so the read API's indexed head can be too old for it.
   */
  async latestBlockTime(): Promise<bigint> {
    try {
      const block = await this.client.getBlock({ blockTag: "latest" });
      return block.timestamp;
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "block time unavailable");
    }
  }

  /** Whether the pool already took a deposit with this opening. A v1 pool doesn't track it. */
  async innerUsed(inner: Hex): Promise<boolean> {
    if (PRIVATE_RECORD_VERSION === 1) return false;
    try {
      return await this.client.readContract({ address: this.deployment!.pool, abi: POOL_READS_V2, functionName: "usedInner", args: [inner] });
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "deposit check unavailable");
    }
  }

  /** The read API's `maxCloseSpreadBps` when it serves one, else the market's own config. A v1 market has no cap. */
  private async closeSpreadCap(id: bigint, served: string | undefined): Promise<bigint | null> {
    if (served !== undefined) return BigInt(served);
    if (PRIVATE_RECORD_VERSION === 1) return null;
    const known = this.closeSpreadCaps.get(id);
    if (known !== undefined) return known;
    try {
      const m = await this.batchClient.readContract({ address: this.deployment!.pool, abi: POOL_READS_V2, functionName: "market", args: [id] });
      this.closeSpreadCaps.set(id, m.maxCloseSpreadBps);
      return m.maxCloseSpreadBps;
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "market config unavailable");
    }
  }

  private async loadTokens(addresses: readonly Address[]): Promise<void> {
    const unknown = addresses.filter((a) => !this.tokens.has(a.toLowerCase()));
    const loaded = await Promise.all(unknown.map(async (address) => {
      const [symbol, name, decimals] = await Promise.all([this.client.readContract({ address, abi: erc20Abi, functionName: "symbol" }), this.client.readContract({ address, abi: erc20Abi, functionName: "name" }), this.client.readContract({ address, abi: erc20Abi, functionName: "decimals" })]);
      const shown = FIXTURE_DISPLAY[symbol];
      return { address, decimals, symbol: shown?.symbol ?? symbol, name: shown?.name ?? name };
    })).catch((error: unknown) => {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "token metadata unavailable");
    });
    // In deployment order, so token lists read the same on every load.
    for (const t of loaded) this.tokens.set(t.address.toLowerCase(), t);
  }

  private async loadMarkets(): Promise<void> {
    interface MarketRow {
      market: string; asset: Address; feedId: Hex; scale: string; imrWad: string; mmrWad: string; penaltyBps: string; maxFundingPerHourWad: string; takerFeeBps: string; maxOiUsdWad: string; maxPairSize: string; maxCloseSpreadBps?: string;
      funding: { index: string; lastEpoch: string; epochs: number }; mark: string; markFresh: boolean; markUpdatedAt: string;
    }
    const { markets } = await readJson<{ markets: MarketRow[] }>("/v1/markets");
    const now = this.chainNow;
    const caps = await Promise.all(markets.map((m) => this.closeSpreadCap(BigInt(m.market), m.maxCloseSpreadBps)));
    this.markets = markets.map((m, i) => ({
      id: BigInt(m.market), label: keyForMarket(BigInt(m.market)) ?? `Market ${m.market}`, collateral: m.asset, feedId: m.feedId, fundingPerSecondWad: null, history: [], mark: m.markFresh ? BigInt(m.mark) : null, markFresh: m.markFresh,
      markAgeSeconds: now !== null ? Math.max(0, Number(now - BigInt(m.markUpdatedAt))) : null, imrWad: BigInt(m.imrWad), mmrWad: BigInt(m.mmrWad), penaltyBps: BigInt(m.penaltyBps), scale: BigInt(m.scale), takerFeeBps: BigInt(m.takerFeeBps),
      maxPairSize: BigInt(m.maxPairSize), maxCloseSpreadBps: caps[i] ?? null, maxOiUsdWad: BigInt(m.maxOiUsdWad), maxFundingPerHourWad: BigInt(m.maxFundingPerHourWad), fundingIndex: BigInt(m.funding.index), fundingLastEpoch: BigInt(m.funding.lastEpoch), fundingEpochs: m.funding.epochs,
    }));
    const [, pools] = await Promise.all([
      this.syncFunding(markets.map((m) => ({ id: BigInt(m.market), epochs: m.funding.epochs }))),
      readJson<{ spot: Address | null; pools: { id: string; token0: Hex; token1: Hex; feeBps: string; seeded: boolean }[] }>("/v1/spot/pools"),
    ]);
    for (const [id, view] of this.createdViews) if (!this.markets.some((m) => m.id === id)) this.markets.push(view);
    this.createdRun ??= this.loadCreatedMarkets()
      .catch((error: unknown) => console.warn("rooq: created markets not read from chain yet", error))
      .finally(() => {
        this.createdChecked = true;
        this.createdRun = null;
      });
    await this.loadPriceHistory();
    const low = (x: Hex): Hex => `0x${x.slice(-40)}`;
    this.pools = pools.pools.map((p) => ({ id: BigInt(p.id), token0: low(p.token0), token1: low(p.token1), feeBps: BigInt(p.feeBps), seeded: p.seeded }));
  }

  /** Tiers come from the contract. Created markets are read from chain too, so one the services haven't listed still shows. */
  private async loadCreatedMarkets(): Promise<void> {
    const d = this.deployment!;
    const client = this.client;
    let registry: Address;
    try {
      if (this.create && Date.now() - this.createLoadedAt < CREATE_INFO_MS) {
        await this.addCreatedMarkets(this.create.module);
        return;
      }
      registry = await client.readContract({ address: d.pool, abi: POOL_READS, functionName: "marketsModule" });
      if (BigInt(registry) === 0n) return;
      const count = await client.readContract({ address: registry, abi: MARKETS_ABI, functionName: "tierCount" });
      const tiers = await Promise.all(Array.from({ length: Number(count) }, (_, i) => client.readContract({ address: registry, abi: MARKETS_ABI, functionName: "tier", args: [BigInt(i)] })));
      const oracle = await client.readContract({ address: d.pool, abi: POOL_READS, functionName: "oracle" });
      const feeds = await Promise.all(CREATABLE_FEEDS.map(async (name) => {
        const id = keccak256(toBytes(name));
        const [approved, taken] = await Promise.all([client.readContract({ address: oracle, abi: ORACLE_READS, functionName: "isApproved", args: [id] }), client.readContract({ address: registry, abi: MARKETS_ABI, functionName: "feedTaken", args: [id] })]);
        return { id, label: name.split(":").at(-1) ?? name, approved, taken };
      }));
      this.create = { module: registry, tiers: tiers.map((t, i) => ({ id: i, ...t })), feeds, collateral: d.asset };
      this.createLoadedAt = Date.now();
      await this.addCreatedMarkets(registry);
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "market registry unavailable");
    }
  }

  /** Markets created after deployment, found from their events and read once each. */
  private async addCreatedMarkets(registry: Address): Promise<void> {
    const d = this.deployment!;
    const client = this.client;
    try {
      const head = this.head ?? (await client.getBlockNumber({ cacheTime: 0 }));
      // The read API lists every market created up to its synced block (the services add them as they index), so the chain
      // scan only covers what it hasn't reached yet. Scanning from deployment instead read millions of blocks per visit.
      // A read API that left one out would only hide it from the list; it never touches funds.
      const scanFrom = this.marketsFrom ?? (this.syncedBlock !== null && this.syncedBlock > d.startBlock ? this.syncedBlock : d.startBlock);
      this.marketsFrom = await scanLogs(scanFrom, head, async (fromBlock, toBlock) => {
        const logs = await client.getLogs({ address: registry, event: CREATED_EVENT, fromBlock, toBlock });
        for (const l of logs) this.createdMarkets.push({ id: l.args.market!, feedId: l.args.feedId! });
      });
      if (this.createdMarkets.length === 0) return;
      const oracle = await client.readContract({ address: d.pool, abi: POOL_READS, functionName: "oracle" });
      for (const c of this.createdMarkets) {
        if (this.createdViews.has(c.id) || this.markets.some((m) => m.id === c.id)) continue;
        const [m, f, price, cap] = await Promise.all([
          client.readContract({ address: d.pool, abi: POOL_READS, functionName: "market", args: [c.id] }), client.readContract({ address: d.pool, abi: POOL_READS, functionName: "funding", args: [c.id] }),
          client.readContract({ address: oracle, abi: ORACLE_READS, functionName: "getPrice", args: [c.feedId] }), this.closeSpreadCap(c.id, undefined),
        ]);
        this.createdViews.set(c.id, {
          id: c.id, label: keyForMarket(c.id) ?? `Market ${c.id}`, collateral: m.asset, feedId: c.feedId, fundingPerSecondWad: null, history: [], mark: price[2] ? price[0] : null, markFresh: price[2], markAgeSeconds: this.chainNow !== null ? Math.max(0, Number(this.chainNow - price[1])) : null,
          imrWad: m.imrWad, mmrWad: m.mmrWad, penaltyBps: m.penaltyBps, scale: m.scale, takerFeeBps: m.takerFeeBps, maxPairSize: m.maxPairSize, maxCloseSpreadBps: cap, maxOiUsdWad: m.maxOiUsdWad, maxFundingPerHourWad: m.maxFundingPerHourWad, fundingIndex: f.index, fundingLastEpoch: f.lastEpoch, fundingEpochs: 0,
        });
      }
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "market registry unavailable");
    }
  }

  /** Public oracle updates, for the chart. One price everywhere: the private market's own feed. */
  private async loadPriceHistory(): Promise<void> {
    const d = this.deployment!;
    const client = this.client;
    if (this.publicLoaded) {
      this.markets = this.markets.map((m) => this.withHistory(m, this.priceLogs.get(m.id)?.points ?? []));
      return;
    }
    // Chart history is best effort: a rate-limited or slow log scan leaves a market with the points it has (funding epochs and
    // the current mark) instead of failing the whole market list. The scan resumes from where it stopped on the next sync.
    let oracle: Address;
    let head: bigint;
    try {
      oracle = await client.readContract({ address: d.pool, abi: POOL_READS, functionName: "oracle" });
      head = await client.getBlockNumber({ cacheTime: 0 });
    } catch {
      this.markets = this.markets.map((m) => this.withHistory(m, this.priceLogs.get(m.id)?.points ?? []));
      return;
    }
    const recent = head > PRICE_LOOKBACK_BLOCKS ? head - PRICE_LOOKBACK_BLOCKS : 0n;
    this.markets = await Promise.all(this.markets.map(async (m) => {
      const floor = d.startBlock > recent ? d.startBlock : recent;
      // Rows filled from /v1/public carry no scan cursor, so a fallback scan starts at the lookback window, never block 0.
      const row = this.priceLogs.get(m.id) ?? { from: floor, points: [] as PricePoint[] };
      if (row.from < floor) row.from = floor;
      try {
        const feed = await client.readContract({ address: oracle, abi: ORACLE_READS, functionName: "feedConfig", args: [m.feedId] }).catch(() => null);
        if (feed) {
          const decimals = await client.readContract({ address: feed, abi: FEED_ABI, functionName: "decimals" });
          row.from = await scanLogs(row.from, head, async (fromBlock, toBlock) => {
            const logs = await client.getLogs({ address: feed, event: ANSWER_EVENT, fromBlock, toBlock });
            for (const l of logs) row.points.push({ time: Number(l.args.updatedAt), price: Number(l.args.current) / 10 ** decimals });
          });
        }
      } catch {
        // Keep what was read; `row.from` only advances past fully read ranges.
      }
      this.priceLogs.set(m.id, row);
      return this.withHistory(m, row.points);
    }));
  }

  /** The chart line and the funding rate, from oracle points, funding epochs and the current mark. */
  private withHistory(m: MarketView, points: readonly PricePoint[]): MarketView {
    const byTime = new Map(points.map((p) => [p.time, p]));
    for (const e of this.funding.get(m.id) ?? []) byTime.set(e.asOf, { time: e.asOf, price: Number(e.mark) / 1e18 });
    if (m.mark !== null && this.chainNow !== null) byTime.set(Number(this.chainNow), { time: Number(this.chainNow), price: Number(m.mark) / 1e18 });
    const history = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-1000);
    const epochs = this.funding.get(m.id) ?? [];
    const last = epochs.at(-1);
    const prev = epochs.at(-2)?.index ?? m.fundingIndex;
    const fundingPerSecondWad = last && last.dt > 0n && last.mark > 0n ? ((last.index - (epochs.length > 1 ? prev : FUNDING_INDEX_ZERO)) * 10n ** 18n) / last.mark / last.dt : null;
    return { ...m, history, fundingPerSecondWad };
  }

  private async loadRelayer(): Promise<void> {
    const info = await fetchJson<{ address: { auth: string; pk: { x: string; y: string } } | null; minimums: { asset: Hex; amount: string }[] }>("relayer", `${PRIVATE_RELAYER_URL}/v1/relayer`);
    this.relayerFees = info.minimums.map((m) => ({ asset: m.asset, amount: BigInt(m.amount) }));
    this.relayerFeeAddress = info.address ? { auth: BigInt(info.address.auth), pk: { x: BigInt(info.address.pk.x), y: BigInt(info.address.pk.y) } } : null;
  }

  private async syncTree(): Promise<void> {
    if (!this.treeState) {
      const { MerkleTree } = await import("@rooq/private-sdk");
      let tree: MerkleTree | null = null;
      if (this.pendingLayers) {
        try {
          tree = MerkleTree.fromLayers(this.pendingLayers);
        } catch (error) {
          console.warn("rooq: stored note tree unusable, rebuilding it", error);
        }
        this.pendingLayers = null;
      }
      this.treeState = tree ?? new MerkleTree();
    }
    // Finished blocks fetched by loadHistory, inserted in order while they continue the tree exactly where it stands.
    for (const c of this.leafChunks) {
      if (c.from > this.tree.size) break;
      this.tree.insertMany(c.leaves.slice(this.tree.size - c.from).map(BigInt));
    }
    this.leafChunks = [];
    for (;;) {
      const page = await readJson<{ leaves: Hex[]; processed: number; root: Hex }>(`/v1/tree/leaves?from=${this.tree.size}&limit=512`);
      this.tree.insertMany(page.leaves.map(BigInt));
      this.processed = page.processed;
      if (page.leaves.length === 0 || this.tree.size >= page.processed) {
        this.root = page.root;
        return;
      }
    }
  }

  private async syncLogs(): Promise<void> {
    if (await this.loadPublic()) return;
    const d = this.deployment!;
    const head = await this.client.getBlockNumber({ cacheTime: 0 });
    const block = await this.client.getBlock({ blockNumber: head });
    this.head = head;
    this.chainNow = block.timestamp;
    this.logsFrom = await scanLogs(this.logsFrom ?? d.startBlock, head, async (fromBlock, toBlock) => {
      const logs = await this.client.getLogs({ address: d.pool, events: POOL_EVENTS, fromBlock, toBlock });
      for (const l of logs) {
        const at = { block: l.blockNumber, tx: l.transactionHash };
        if (l.eventName === "NullifiersSpent" || l.eventName === "RecordsConsumed") {
          for (const nf of l.args.nullifiers ?? []) this.spent.set(nf.toLowerCase(), at);
        } else if (l.eventName === "ExitRequested") {
          this.exits.set(l.args.nullifier!.toLowerCase(), l.args.matureAt!);
        } else if (l.eventName === "PairClosed") {
          this.ends.set(l.args.nullifier!.toLowerCase(), { ...at, kind: "closed", mark: l.args.mark!, mode: l.args.mode! });
        } else if (l.eventName === "PairLiquidated") {
          this.ends.set(l.args.nullifier!.toLowerCase(), { ...at, kind: "liquidated", mark: l.args.mark!, mode: null });
        } else if (l.eventName === "Unshielded") {
          this.unshields.push({ ...at, asset: l.args.asset!, recipient: l.args.recipient!, amount: l.args.amount! });
        }
      }
    });
  }

  /** What anyone can see with no account: market prices, pools and the current head. Pages no private data. */
  async syncPublic(): Promise<void> {
    assertDeployed();
    if (!this.restoreTried) await this.loadDeployment();
    const [s, fromApi] = await Promise.all([readJson<{ syncedBlock: string | null; processed: number; queueLength: number; root: Hex }>("/v1/sync"), this.loadPublic()]);
    this.syncedBlock = s.syncedBlock === null ? null : BigInt(s.syncedBlock);
    this.queueLength = s.queueLength;
    this.processed = s.processed;
    this.root = s.root;
    await this.loadDeployment();
    if (!fromApi) {
      try {
        this.head = await this.client.getBlockNumber({ cacheTime: 0 });
        this.chainNow = (await this.client.getBlock({ blockNumber: this.head })).timestamp;
      } catch (error) {
        throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "head unavailable");
      }
    }
    await Promise.all([this.loadMarkets(), this.loadRelayerStatus()]);
    this.persist();
  }

  /**
   * The refresh timer and an order about to be proved both sync. Overlapping runs would read the same page from the same
   * position and add its rows twice, so each waits for the one before it.
   */
  readonly sync = oneAtATime(() => this.syncNow());

  private async syncNow(): Promise<void> {
    assertDeployed();
    if (!this.restoreTried) await this.loadDeployment();
    const s = await readJson<{ syncedBlock: string | null; head: string; processed: number; queueLength: number; root: Hex; reorgs: number }>("/v1/sync");
    if (this.reorgsSeen !== null && s.reorgs !== this.reorgsSeen) this.reset();
    this.reorgsSeen = s.reorgs;
    this.syncedBlock = s.syncedBlock === null ? null : BigInt(s.syncedBlock);
    this.queueLength = s.queueLength;
    if (this.tokens.size === 0) await this.loadPublic();
    await this.loadDeployment();
    await this.loadHistory(s.reorgs, s.processed);
    await pageEach(readPage<{ leafIndex: number; kind: number; commitment: Hex; ciphertext: Hex[]; block: string }>("/v1/records"), this.recordsFrom, (items) => {
      for (const r of items) this.records.push({ leafIndex: r.leafIndex, kind: r.kind, commitment: BigInt(r.commitment), ciphertext: r.ciphertext.map(BigInt), block: BigInt(r.block) });
      this.recordsFrom = items.at(-1)!.leafIndex + 1;
    });
    await pageEach(readPage<{ leafIndex: number; asset: Hex; amount: string; inner: Hex; block: string }>("/v1/deposits"), this.depositsFrom, (items) => {
      for (const d of items) this.deposits.push({ leafIndex: d.leafIndex, asset: BigInt(d.asset), amount: BigInt(d.amount), inner: BigInt(d.inner), block: BigInt(d.block) });
      this.depositsFrom = items.at(-1)!.leafIndex + 1;
    });
    await this.syncTree();
    if (`0x${this.tree.root().toString(16).padStart(64, "0")}` !== this.root) {
      this.reset();
      throw new ServiceDown("read", "ROOT_MISMATCH");
    }
    await this.anchor();
    try {
      await this.syncLogs();
    } catch (error) {
      if (error instanceof ServiceDown) throw error;
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "log read failed");
    }
    await Promise.all([this.loadMarkets(), this.loadRelayerStatus()]);
    this.persist();
  }

  /**
   * Brings every market's funding epochs up to the count the market reports. One request reads new epochs of all markets
   * at once (the wallet's position is how many it holds); each market is then checked against its own count, and any that
   * doesn't match, or a read API without the combined route, is read market by market as before.
   */
  private async syncFunding(markets: readonly { id: bigint; epochs: number }[]): Promise<void> {
    const behind = () => markets.filter((m) => (this.funding.get(m.id)?.length ?? 0) < m.epochs);
    if (behind().length === 0) return;
    if (this.allFundingRoute) {
      try {
        let from = 0;
        for (const e of this.funding.values()) from += e.length;
        for (;;) {
          const page = await readJson<{ items: { market: string; index: string; mark: string; block: string; asOf: string; dt: string }[]; nextFrom: number | null }>(`/v1/funding?from=${from}`, PAGE_TIMEOUT_MS);
          for (const e of page.items) {
            const id = BigInt(e.market);
            const have = this.funding.get(id) ?? [];
            // A position that ran ahead of a market can repeat an epoch it holds: keep each market strictly in time order.
            if (have.length > 0 && Number(e.asOf) <= have.at(-1)!.asOf) continue;
            have.push({ index: BigInt(e.index), mark: BigInt(e.mark), block: BigInt(e.block), asOf: Number(e.asOf), dt: BigInt(e.dt) });
            this.funding.set(id, have);
          }
          from += page.items.length;
          if (page.nextFrom === null || page.items.length === 0) break;
        }
      } catch (error) {
        if (!(error instanceof ServiceDown)) throw error;
        if (error.detail.startsWith("404")) this.allFundingRoute = false;
        else console.warn("rooq: combined funding read failed, reading by market", error);
      }
    }
    for (const m of markets) if ((this.funding.get(m.id)?.length ?? 0) > m.epochs) this.funding.delete(m.id);
    await inBatches(behind(), FUNDING_PARALLEL, (m) => this.loadFunding(m.id, m.epochs));
  }

  /**
   * Appends the funding epochs this wallet doesn't have yet, for one market. Epochs never change once written, so a market
   * reads only its new ones, and an epoch read before a timeout stays read. Every market is read, never only the ones held.
   */
  private async loadFunding(market: bigint, epochs: number): Promise<void> {
    const have = this.funding.get(market) ?? [];
    while (have.length < epochs) {
      const page = await readJson<{ items: { index: string; mark: string; block: string; asOf: string; dt: string }[] }>(`/v1/markets/${market}/funding?from=${have.length}&limit=${FUNDING_PAGE}&fields=compact`, PAGE_TIMEOUT_MS);
      if (page.items.length === 0) break;
      for (const e of page.items) have.push({ index: BigInt(e.index), mark: BigInt(e.mark), block: BigInt(e.block), asOf: Number(e.asOf), dt: BigInt(e.dt) });
      this.funding.set(market, have);
    }
  }

  /** A dead relayer must not stop a wallet reading its own balances: that's when it needs the direct exit most. */
  private async loadRelayerStatus(): Promise<void> {
    try {
      await this.loadRelayer();
      this.relayerDown = false;
    } catch (error) {
      if (!(error instanceof ServiceDown)) throw error;
      this.relayerDown = true;
    }
  }

  /**
   * Reads the claim ratio of every folded open-interest change in every market, so the RPC never sees which claim
   * this wallet holds. Incremental: a market is read again only after its funding advances.
   */
  async syncFoldedRatios(): Promise<void> {
    const pool = this.deployment!.pool;
    const client = this.batchClient;
    const reader: FoldedReader = {
      consumed: async (market) => (await client.readContract({ address: pool, abi: POOL_READS, functionName: "funding", args: [market] })).consumed,
      // One Multicall3 request per chunk instead of one eth_call per delta. Every visitor still reads every delta.
      oiDeltas: (market, indices) => client.multicall({ multicallAddress: MULTICALL3, allowFailure: false, batchSize: MULTICALL_BYTES, contracts: indices.map((i) => ({ address: pool, abi: FOLDED_ABI, functionName: "oiDelta", args: [market, i] }) as const) }),
      ratiosPlusOne: (deltas) => client.multicall({ multicallAddress: MULTICALL3, allowFailure: false, batchSize: MULTICALL_BYTES, contracts: deltas.map((d) => ({ address: pool, abi: FOLDED_ABI, functionName: "foldedRatioPlusOne", args: [d] }) as const) }),
    };
    try {
      await this.folded.refresh(this.markets.map((m) => ({ id: m.id, stamp: `${m.fundingLastEpoch}:${m.fundingEpochs}` })), reader);
    } catch (error) {
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "claim ratios unavailable");
    }
  }

  /** From the last syncFoldedRatios. Null until the claim's epoch has folded. */
  foldedRatio(delta: Hex): bigint | null {
    return this.folded.get(delta);
  }

  fundingIndexAt(market: bigint, block: bigint): bigint | null {
    let at: bigint | null = null;
    for (const e of this.funding.get(market) ?? []) if (e.block <= block) at = e.index;
    return at;
  }

  async relaySend(action: string, body: string): Promise<{ id: Hex; status: string }> {
    const res = await fetch(`${PRIVATE_RELAYER_URL}/v1/relay/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30_000) }).catch((error: unknown) => {
      throw new ServiceDown("relayer", error instanceof Error ? error.message : "unreachable");
    });
    const json = (await res.json()) as { id?: Hex; status?: string; reasonCode?: string; message?: string };
    if (!res.ok || !json.id) throw new RelayRefused(json.reasonCode ?? "RELAY_REFUSED", json.message ?? `Relayer answered ${res.status}`, res.status);
    return { id: json.id, status: json.status ?? "pending" };
  }

  async relayJob(id: Hex): Promise<{ status: string; reasonCode: string | null; tx: Hex | null; block: string | null; canRetry: boolean } | null> {
    const res = await fetch(`${PRIVATE_RELAYER_URL}/v1/jobs/${id}`, { signal: AbortSignal.timeout(8_000), cache: "no-store" }).catch((error: unknown) => {
      throw new ServiceDown("relayer", error instanceof Error ? error.message : "unreachable");
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new ServiceDown("relayer", `${res.status}`);
    return (await res.json()) as { status: string; reasonCode: string | null; tx: Hex | null; block: string | null; canRetry: boolean };
  }

  async receipt(hash: Hex): Promise<{ status: "success" | "reverted"; block: bigint } | null> {
    try {
      const r = await this.client.getTransactionReceipt({ hash });
      return { status: r.status, block: r.blockNumber };
    } catch (error) {
      if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return null;
      throw new ServiceDown(RPC_SOURCE, error instanceof Error ? error.message : "receipt unavailable");
    }
  }

  async blockTime(block: bigint): Promise<bigint | null> {
    const cached = this.blockTimes.get(block);
    if (cached !== undefined) return cached;
    const b = await this.client.getBlock({ blockNumber: block }).catch(() => null);
    if (!b) return null;
    this.blockTimes.set(block, b.timestamp);
    return b.timestamp;
  }
}

export class RelayRefused extends Error {
  constructor(readonly reason: string, message: string, readonly status: number) {
    super(message);
  }
}
