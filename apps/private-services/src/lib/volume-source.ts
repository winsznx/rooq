import { recNullifier, RECORD_LOCK, RECORD_PAIR, ROLE_SWAP, toHex32, type LockRecord, type PairRecord, type RingHit } from "@rooq/private-sdk";
import { getAddress, numberToHex, parseAbi, type Address, type Hex } from "viem";
import { MIN_ADMIN_TOKEN_LENGTH, requireBearer } from "./analytics-auth";
import { erc20Reader, TokenBook } from "./analytics-tokens";
import type { Env } from "./config";
import { json, type Route } from "./http";
import { errorMessage, type Logger } from "./log";
import type { ServiceContext } from "./service";
import { volumeBuckets, tradesOf, type PairVersion, type SpotAsset, type SwapOrder, type Trade, type VolumeBucket, type VolumeVenue } from "./trade-volume";

const FEED_CONFIG_ABI = parseAbi([
  "struct FeedConfig { address aggregator; address asset; uint32 heartbeat; uint8 decimals; bool approved; uint256 minPrice; uint256 maxPrice; }",
  "function feedConfig(bytes32 feedId) view returns (FeedConfig)",
]);

/** Block times read per tick, one after another. A backfill takes minutes and never bursts past a public RPC's rate limit. */
const BLOCKS_PER_TICK = 8;
const VOLUME_PER_MINUTE = 60;
export const VOLUME_PATH = "/v1/internal/volume";

export interface VolumeMarket {
  readonly venue: VolumeVenue;
  readonly id: number;
  readonly label: string;
}

export interface VolumeSnapshot {
  readonly chainId: number;
  readonly buckets: readonly VolumeBucket[];
  readonly markets: readonly VolumeMarket[];
  /** Records and block times still to read. The buckets are a partial total until this is zero. */
  readonly pending: number;
  /** Records no held key opens, so their trades are missing for good. */
  readonly unreadable: number;
}

/** What the worker has already decrypted, by commitment: undefined before it got there, null when no key opens it. */
export interface DecodedRecords {
  pair(commitment: bigint): RingHit<PairRecord> | null | undefined;
  lock(commitment: bigint): RingHit<LockRecord> | null | undefined;
}

const tokenAddress = (id: bigint): Address => getAddress(numberToHex(id, { size: 20 }));

/** Reference tokens are named "mBNB-REF"; the market reads as BNB. */
export const marketLabel = (symbol: string): string => /^m(.+)-REF$/.exec(symbol)?.[1] ?? (symbol === "WETH" ? "ETH" : symbol);

/** Rebuilds trading volume from the chain and the records a risk key opens, so it holds no state worth keeping. */
export class VolumeSource {
  private readonly times = new Map<bigint, number>();
  private readonly nullifiers = new Map<bigint, Hex>();
  private readonly feedAssets = new Map<bigint, Address>();
  private readonly tokens: TokenBook;
  private generation = -1;

  constructor(
    private readonly ctx: ServiceContext,
    private readonly decoded: DecodedRecords,
  ) {
    this.tokens = new TokenBook(erc20Reader(ctx.chain.client), ctx.log);
  }

  /** Never throws: volume must not hold up liquidations or mark the worker degraded. */
  async tick(): Promise<void> {
    try {
      await this.readAssets();
      await this.readTimes();
    } catch (error) {
      this.ctx.log.warn("volume_tick_failed", { message: errorMessage(error) });
    }
  }

  snapshot(): VolumeSnapshot {
    this.dropStaleTimes();
    const { trades, undecoded, unreadable } = this.collect();
    const { buckets, pending } = volumeBuckets(trades, (block) => this.times.get(block));
    return { chainId: this.ctx.chain.chain.id, buckets, markets: this.markets(), pending: pending + undecoded + this.missingAssets(), unreadable };
  }

  private collect(): { trades: Trade[]; undecoded: number; unreadable: number } {
    const { ledger } = this.ctx;
    const pairs: PairVersion[] = [];
    const swaps: SwapOrder[] = [];
    let undecoded = 0;
    let unreadable = 0;
    for (const r of ledger.records) {
      if (r.kind !== RECORD_PAIR && r.kind !== RECORD_LOCK) continue;
      const hit = r.kind === RECORD_PAIR ? this.decoded.pair(r.commitment) : this.decoded.lock(r.commitment);
      if (hit === undefined) undecoded++;
      else if (hit === null) unreadable++;
      else if ("size" in hit.value) {
        pairs.push({ market: hit.value.market, size: hit.value.size, entry: hit.value.entry, nullifier: this.nullifier(r.commitment, hit.value.recNonce), tx: r.tx, block: r.block });
      } else if (hit.value.role === ROLE_SWAP) {
        swaps.push({ pool: hit.value.market, asset: hit.value.asset, amount: hit.value.amount, nullifier: this.nullifier(r.commitment, hit.value.recNonce) });
      }
    }
    const trades = tradesOf({
      pairs, swaps, ends: ledger.ends, marks: ledger.funding, poolTxs: new Set(ledger.spotUpdates.map((u) => u.tx)),
      spentIn: (nf) => ledger.consumption(nf), spotAsset: (asset) => this.spotAsset(asset),
    });
    return { trades, undecoded, unreadable };
  }

  private nullifier(commitment: bigint, nonce: bigint): Hex {
    let nf = this.nullifiers.get(commitment);
    if (!nf) {
      nf = toHex32(recNullifier(commitment, nonce));
      this.nullifiers.set(commitment, nf);
    }
    return nf;
  }

  private dropStaleTimes(): void {
    if (this.ctx.ledger.generation === this.generation) return;
    this.generation = this.ctx.ledger.generation;
    this.times.clear();
  }

  private async readTimes(): Promise<void> {
    this.dropStaleTimes();
    const blocks = new Set(this.collect().trades.map((t) => t.block).filter((b) => !this.times.has(b)));
    for (const blockNumber of [...blocks].slice(0, BLOCKS_PER_TICK)) {
      const generation = this.generation;
      const block = await this.ctx.chain.client.getBlock({ blockNumber });
      if (generation !== this.ctx.ledger.generation) return;
      this.times.set(blockNumber, Number(block.timestamp));
    }
  }

  /** The asset each market's feed prices names the market and values that token in a swap. */
  private async readAssets(): Promise<void> {
    const { chain } = this.ctx;
    const missing = chain.markets.filter((m) => !this.feedAssets.has(m.id));
    const configs = await Promise.all(missing.map((m) => chain.client.readContract({ address: chain.oracle, abi: FEED_CONFIG_ABI, functionName: "feedConfig", args: [m.feedId] })));
    missing.forEach((m, i) => this.feedAssets.set(m.id, getAddress(configs[i]!.asset)));
    await this.tokens.load(this.assetAddresses());
  }

  private assetAddresses(): Address[] {
    return [this.ctx.chain.asset, ...this.feedAssets.values(), ...this.ctx.chain.spotPools.flatMap((p) => [tokenAddress(p.token0), tokenAddress(p.token1)])];
  }

  /** Until a pool token's decimals are read its swaps would show as unpriced, which is a claim this can't make yet. */
  private missingAssets(): number {
    return this.ctx.chain.spotPools.flatMap((p) => [p.token0, p.token1]).filter((t) => !this.tokens.info(tokenAddress(t))).length;
  }

  private spotAsset(asset: bigint): SpotAsset | undefined {
    const address = tokenAddress(asset);
    const info = this.tokens.info(address);
    if (!info) return undefined;
    if (address === getAddress(this.ctx.chain.asset)) return { decimals: info.decimals, market: "collateral" };
    const market = [...this.feedAssets].find(([, feedAsset]) => feedAsset === address)?.[0] ?? null;
    return { decimals: info.decimals, market };
  }

  private markets(): VolumeMarket[] {
    const { chain } = this.ctx;
    const symbol = (address: Address | undefined): string | null => (address ? (this.tokens.info(address)?.symbol ?? null) : null);
    const perps = chain.markets.map((m): VolumeMarket => ({ venue: "perps", id: Number(m.id), label: marketLabel(symbol(this.feedAssets.get(m.id)) ?? `Market ${m.id}`) }));
    const spot = chain.spotPools.map((p): VolumeMarket => {
      const names = [p.token0, p.token1].map((t) => symbol(tokenAddress(t)));
      return { venue: "spot", id: Number(p.id), label: names.every((n) => n !== null) ? names.join("/") : `Pool ${p.id}` };
    });
    return [...perps, ...spot];
  }
}

/** Reads VOLUME_API_TOKEN and removes it from the environment. Null when it is unset or too short to rely on. */
export function takeVolumeToken(env: Env, log: Logger): string | null {
  const raw = env.VOLUME_API_TOKEN?.trim() ?? "";
  delete env.VOLUME_API_TOKEN;
  if (raw === "") return null;
  if (raw.length >= MIN_ADMIN_TOKEN_LENGTH) return raw;
  log.warn("volume_disabled", { reason: "VOLUME_API_TOKEN_TOO_SHORT" });
  return null;
}

const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Trading volume for the owner's admin, read by the analytics service on this host. Never make this public, and never build a
 * public figure from it: in a market with few trades a total is one person's position size. So it exists only on
 * loopback, behind a token, and only when that token is set.
 */
export function volumeRoutes(source: Pick<VolumeSource, "snapshot">, token: string | null, hostname: string, log: Logger): Route[] {
  if (token === null) return [];
  if (!LOOPBACK.has(hostname)) {
    log.warn("volume_disabled", { reason: "NOT_LOOPBACK" });
    return [];
  }
  return [{
    method: "GET",
    pattern: VOLUME_PATH,
    perMinute: VOLUME_PER_MINUTE,
    handler: ({ req }) => {
      requireBearer(req, token);
      return json(source.snapshot());
    },
  }];
}
