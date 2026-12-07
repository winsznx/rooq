/**
 * A shielded wallet that trades perps with no browser: it reads the public read API, proves on this machine and sends
 * proofs through the public relayer, the same way the web app does. The agent demo script drives it; the local test
 * drives it against a LocalStack. It shields from its own EOA, so its key never leaves the caller.
 */
import {
  CLOSE_TAKER, closeWitness, depositDerivation, depositOpening, deriveKeys, lockAddressKeys, lockWitness, MAX_INTENT_LIFETIME, MerkleTree, noteInner, openPair, PAIR_CT_LEN, PAIR_CT_TAKER, pairCommitment,
  RECORD_PAIR, recNullifier, takerTerms, toHex32, type CloseOutcome, type PairRecord, type Point, type PrivateAddress, type ShieldedDeposit, type WalletKeys,
} from "@rooq/private-sdk";
import { erc20Abi, parseAbi, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from "viem";
import { bytesToHex, sleep } from "./chain";
import type { Provers } from "./provers";
import { ShieldedWallet, type SpendableNote, type WalletRecord } from "./wallet";

const WAD = 10n ** 18n;
const BPS = 10_000n;

export interface MarketView {
  readonly market: string;
  readonly imrWad: string;
  readonly mmrWad: string;
  readonly scale: string;
  readonly takerFeeBps: string;
  readonly maxPairSize: string;
  readonly closeOnly?: boolean;
  readonly mark: string | null;
  readonly markFresh: boolean;
  readonly funding: { readonly index: string; readonly lastEpoch: string; readonly epochs: number };
}

export interface SyncView { readonly syncedBlock: string; readonly processed: number; readonly queueLength: number }

/** What the agent's decision step hands to the wallet. Sizes are WAD in the market's asset; margin is in collateral units. */
export interface TradeDecision {
  readonly market: bigint;
  readonly isShort: boolean;
  readonly size: bigint;
  readonly margin: bigint;
  readonly reason: string;
}

export interface PoolKeys {
  readonly coordinator: Point;
  readonly riskKeys: readonly [Point, Point];
  readonly feeTo: PrivateAddress;
}

export interface HeldPair {
  readonly pair: PairRecord;
  readonly leafIndex: number;
  readonly nullifier: bigint;
}

export interface Endpoints {
  readonly read: string;
  readonly relay: string;
}

interface RecordRow { leafIndex: number; kind: number; commitment: Hex; ciphertext: Hex[] }
interface DepositRow { leafIndex: number; asset: Hex; amount: string; inner: Hex }

const poolKeysAbi = parseAbi([
  "function coordinatorX() view returns (uint256)", "function coordinatorY() view returns (uint256)",
  "function riskAX() view returns (uint256)", "function riskAY() view returns (uint256)", "function riskBX() view returns (uint256)", "function riskBY() view returns (uint256)",
  "function feeAuth() view returns (uint256)", "function feeX() view returns (uint256)", "function feeY() view returns (uint256)",
]);
const shieldAbi = parseAbi(["function shield(address asset, uint256 amount, bytes32 noteInner)"]);
const faucetAbi = parseAbi(["function faucet(uint256 amount)", "function faucetLimit() view returns (uint256)"]);

const ceilDiv = (a: bigint, b: bigint): bigint => (a === 0n ? 0n : (a - 1n) / b + 1n);

/** Initial margin plus the taker fee at `price`, the same integer rule as the trade ticket. */
export function requiredMargin(m: MarketView, size: bigint, price: bigint): bigint {
  const notional = ceilDiv(size * price, WAD);
  const scale = BigInt(m.scale);
  return ceilDiv(ceilDiv(notional * BigInt(m.imrWad), WAD), scale) + ceilDiv(ceilDiv(notional * BigInt(m.takerFeeBps), BPS), scale);
}

/** Worst fill the taker accepts: above the mark for a long, below it for a short. */
export const limitPrice = (mark: bigint, isShort: boolean, slippageBps: bigint): bigint => (isShort ? (mark * (BPS - slippageBps)) / BPS : (mark * (BPS + slippageBps)) / BPS);

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 120_000, everyMs = 2_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

export async function readPoolKeys(client: PublicClient<Transport, Chain>, pool: Address): Promise<PoolKeys> {
  const read = (functionName: (typeof poolKeysAbi)[number]["name"]): Promise<bigint> => client.readContract({ address: pool, abi: poolKeysAbi, functionName });
  const [cx, cy, ax, ay, bx, by, auth, fx, fy] = await Promise.all((["coordinatorX", "coordinatorY", "riskAX", "riskAY", "riskBX", "riskBY", "feeAuth", "feeX", "feeY"] as const).map(read));
  return { coordinator: { x: cx!, y: cy! }, riskKeys: [{ x: ax!, y: ay! }, { x: bx!, y: by! }], feeTo: { auth: auth!, pk: { x: fx!, y: fy! } } };
}

const relayBody = (proof: Uint8Array, publicInputs: unknown): string => JSON.stringify({ proof: bytesToHex(proof), publicInputs }, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

export interface AgentWalletOptions {
  readonly seed: bigint;
  readonly deploymentId: bigint;
  readonly pool: Address;
  readonly collateral: Address;
  readonly endpoints: Endpoints;
  readonly provers: Provers;
  readonly keys: PoolKeys;
  readonly client: PublicClient<Transport, Chain>;
  readonly eoa: WalletClient<Transport, Chain, Account>;
  /** When set, everything up to the proof runs and nothing is broadcast. */
  readonly dryRun: boolean;
  readonly log: (line: string) => void;
}

export class AgentWallet {
  readonly wallet: ShieldedWallet;
  readonly main: WalletKeys;
  private tree = new MerkleTree();
  private processed = 0;
  private records: WalletRecord[] = [];
  private deposits: ShieldedDeposit[] = [];

  constructor(readonly o: AgentWalletOptions) {
    this.wallet = new ShieldedWallet(o.seed, o.deploymentId);
    this.main = deriveKeys(o.seed);
  }

  sync(): Promise<SyncView> {
    return getJson<SyncView>(`${this.o.endpoints.read}/v1/sync`);
  }

  market(id: bigint): Promise<MarketView> {
    return getJson<MarketView>(`${this.o.endpoints.read}/v1/markets/${id}`);
  }

  async markets(): Promise<MarketView[]> {
    return (await getJson<{ markets: MarketView[] }>(`${this.o.endpoints.read}/v1/markets`)).markets;
  }

  /** Waits until the queue has put every pending leaf in the tree and the read API has seen the chain head. */
  /**
   * Waits until the read API has processed every block up to the one current when this is called, so anything the agent
   * just sent is indexed. Chasing the live head instead never ends on a chain whose blocks come faster than the API polls.
   */
  async settled(timeoutMs = 300_000): Promise<void> {
    const target = await this.o.client.getBlockNumber({ cacheTime: 0 });
    await waitFor("the read API to catch up with the chain", async () => {
      const s = await this.sync();
      return s.processed === s.queueLength && BigInt(s.syncedBlock) >= target;
    }, timeoutMs, 3_000);
  }

  private async pageAll<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ;) {
      const page = await getJson<{ items: T[]; nextFrom: number | null }>(`${this.o.endpoints.read}${path}?from=${from}&limit=256`);
      out.push(...page.items);
      if (page.nextFrom === null) return out;
      from = page.nextFrom;
    }
  }

  async refresh(): Promise<void> {
    const rows = await this.pageAll<RecordRow>("/v1/records");
    this.records = rows.map((r) => ({ leafIndex: r.leafIndex, kind: r.kind, commitment: BigInt(r.commitment), ciphertext: r.ciphertext.map(BigInt) }));
    const deps = await this.pageAll<DepositRow>("/v1/deposits");
    this.deposits = deps.map((d) => ({ leafIndex: d.leafIndex, asset: BigInt(d.asset), amount: BigInt(d.amount), inner: BigInt(d.inner) }));
    const tree = new MerkleTree();
    for (let from = 0; ;) {
      const page = await getJson<{ leaves: Hex[]; processed: number }>(`${this.o.endpoints.read}/v1/tree/leaves?from=${from}&limit=512`);
      for (const leaf of page.leaves) tree.insert(BigInt(leaf));
      from += page.leaves.length;
      if (page.leaves.length === 0 || from >= page.processed) {
        this.processed = page.processed;
        break;
      }
    }
    this.tree = tree;
  }

  private async spentFlags(nullifiers: readonly bigint[]): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < nullifiers.length; i += 200) {
      const chunk = nullifiers.slice(i, i + 200).map(toHex32);
      const res = await getJson<{ spent: boolean[] }>(`${this.o.endpoints.read}/v1/nullifiers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nullifiers: chunk }) });
      out.push(...res.spent);
    }
    return out;
  }

  async notes(): Promise<SpendableNote[]> {
    await this.refresh();
    const all = this.wallet.notes(this.records, this.deposits, this.processed, () => false);
    const spent = await this.spentFlags(all.map((n) => n.nullifier));
    return all.filter((_, i) => !spent[i]);
  }

  async privateBalance(): Promise<bigint> {
    const asset = BigInt(this.o.collateral);
    return (await this.notes()).filter((n) => n.asset === asset).reduce((s, n) => s + n.value, 0n);
  }

  publicBalance(): Promise<bigint> {
    return this.o.client.readContract({ address: this.o.collateral, abi: erc20Abi, functionName: "balanceOf", args: [this.o.eoa.account.address] });
  }

  private async send(label: string, write: () => Promise<Hex>): Promise<Hex | null> {
    if (this.o.dryRun) {
      this.o.log(`  (dry run) would send ${label}`);
      return null;
    }
    const hash = await write();
    const receipt = await this.o.client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    return hash;
  }

  /** Mints test collateral from the token's public faucet. Only crypto testnets have one. */
  async faucet(amount: bigint): Promise<Hex | null> {
    const limit = await this.o.client.readContract({ address: this.o.collateral, abi: faucetAbi, functionName: "faucetLimit" });
    if (limit === 0n) throw new Error("this collateral has no faucet; fund the agent's address with it directly");
    const take = amount > limit ? limit : amount;
    return this.send("faucet", () => this.o.eoa.writeContract({ address: this.o.collateral, abi: faucetAbi, functionName: "faucet", args: [take] }));
  }

  /** The first deposit index this seed hasn't used, so a top-up never reuses an opening. */
  private nextDepositIndex(): number {
    const derivation = depositDerivation(2, this.o.deploymentId);
    const inners = new Set(this.deposits.map((d) => d.inner));
    let k = 0;
    for (let misses = 0, i = 0; misses < 20; i++) {
      const { rho, blind } = depositOpening(this.o.seed, i, derivation);
      if (inners.has(noteInner(this.main.owner, rho, blind))) {
        k = i + 1;
        misses = 0;
      } else {
        misses++;
      }
    }
    return k;
  }

  /** Approve and shield from the agent's own EOA, as a browser wallet does. The amount is public; what it buys isn't. */
  async shield(amount: bigint): Promise<{ approve: Hex | null; shield: Hex | null }> {
    await this.refresh();
    const k = this.nextDepositIndex();
    const { rho, blind } = depositOpening(this.o.seed, k, depositDerivation(2, this.o.deploymentId));
    const inner = toHex32(noteInner(this.main.owner, rho, blind)) as Hex;
    const approve = await this.send("approve", () => this.o.eoa.writeContract({ address: this.o.collateral, abi: erc20Abi, functionName: "approve", args: [this.o.pool, amount] }));
    const shield = await this.send("shield", () => this.o.eoa.writeContract({ address: this.o.pool, abi: shieldAbi, functionName: "shield", args: [this.o.collateral, amount, inner] }));
    return { approve, shield };
  }

  private nextPayoutIndex(): number {
    return this.wallet.usedAddresses(this.records).next;
  }

  private async submit(action: string, body: string): Promise<string> {
    const res = await fetch(`${this.o.endpoints.relay}/v1/relay/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(60_000) });
    const json = (await res.json()) as { id?: string; reasonCode?: string; message?: string };
    if (!res.ok || !json.id) throw new Error(`relay ${action}: ${res.status} ${json.reasonCode} ${json.message}`);
    return json.id;
  }

  /** Returns the transaction hash once the relayer reports the job confirmed. */
  async waitJob(id: string, timeoutMs = 300_000): Promise<Hex | null> {
    const job = await waitFor(`relayer job ${id}`, async () => {
      const j = await getJson<Record<string, unknown>>(`${this.o.endpoints.relay}/v1/jobs/${id}`);
      if (j.status === "reverted") throw new Error(`job ${id} reverted: ${String(j.reasonCode)}`);
      return j.status === "confirmed" ? j : null;
    }, timeoutMs, 3_000);
    return typeof job.tx === "string" ? (job.tx as Hex) : null;
  }

  /** Funding and the mark are public inputs and a worker may move them first, so a stale proof is re-read and re-proved. */
  private async withReprove<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await fn();
      } catch (error) {
        if (i >= attempts || !(error instanceof Error) || !/INVALID_PROOF|NULLIFIER_SPENT|ORACLE|STALE/.test(error.message)) throw error;
        this.o.log(`  ${error.message.split("\n")[0]}; re-reading the chain and proving again`);
        await this.settled();
      }
    }
  }

  /** Places a taker lock for `d` through the relayer. The coordinator matches it against a maker lock. */
  async open(d: TradeDecision, slippageBps: bigint, ttlSeconds: bigint): Promise<{ payoutIndex: number; payout: WalletKeys; jobId: string | null; limit: bigint }> {
    const m = await this.market(d.market);
    if (m.mark === null || !m.markFresh) throw new Error(`market ${d.market} has no fresh mark`);
    const limit = limitPrice(BigInt(m.mark), d.isShort, slippageBps);
    const need = requiredMargin(m, d.size, limit);
    if (d.margin < need) throw new Error(`margin ${d.margin} is below the ${need} this size needs`);
    const notes = await this.notes();
    const asset = BigInt(this.o.collateral);
    const note = [...notes].sort((a, b) => (a.value < b.value ? -1 : 1)).find((n) => n.asset === asset && n.value >= d.margin);
    if (!note) throw new Error("no single private note covers the margin; shield more first");
    const payoutIndex = this.nextPayoutIndex();
    const payout = lockAddressKeys(this.o.seed, payoutIndex);
    const asOf = (await this.o.client.getBlock()).timestamp;
    const ttl = ttlSeconds > MAX_INTENT_LIFETIME ? MAX_INTENT_LIFETIME : ttlSeconds;
    const w = lockWitness({
      keys: note.keys, deployment: this.o.deploymentId, tree: this.tree, asset, inputs: [note], amount: d.margin, terms: takerTerms(d.market, d.isShort, d.size, limit), expiry: asOf + ttl, asOf,
      coordinator: this.o.keys.coordinator, riskKeys: this.o.keys.riskKeys, payout: { auth: payout.auth, pk: payout.pk }, view: this.main.pk,
    });
    this.o.log("  proving the lock on this machine");
    const proof = await (await this.o.provers.get("lock")).prove(w.inputs);
    if (this.o.dryRun) {
      this.o.log("  (dry run) proof made, not sent to the relayer");
      return { payoutIndex, payout, jobId: null, limit };
    }
    const jobId = await this.submit("lock", relayBody(proof.proof, w.publicInputs));
    return { payoutIndex, payout, jobId, limit };
  }

  /** Latest unspent version of the pair paid to this one-time address. */
  async pairFor(payout: WalletKeys): Promise<HeldPair | null> {
    await this.refresh();
    const versions: HeldPair[] = [];
    for (const r of this.records) {
      if (r.kind !== RECORD_PAIR) continue;
      const pair = openPair(r.ciphertext.slice(PAIR_CT_TAKER * PAIR_CT_LEN, (PAIR_CT_TAKER + 1) * PAIR_CT_LEN), payout.encSk, this.o.deploymentId, r.commitment);
      if (pair) versions.push({ pair, leafIndex: r.leafIndex, nullifier: recNullifier(pairCommitment(this.o.deploymentId, pair), pair.recNonce) });
    }
    const spent = await this.spentFlags(versions.map((v) => v.nullifier));
    return versions.filter((_, i) => !spent[i]).at(-1) ?? null;
  }

  /** The open positions this wallet holds, found by walking its one-time addresses. */
  async openPositions(): Promise<{ payoutIndex: number; payout: WalletKeys; held: HeldPair }[]> {
    await this.refresh();
    const { next } = this.wallet.usedAddresses(this.records);
    const out: { payoutIndex: number; payout: WalletKeys; held: HeldPair }[] = [];
    for (let i = 0; i < next; i++) {
      const payout = lockAddressKeys(this.o.seed, i);
      const held = await this.pairFor(payout);
      if (held) out.push({ payoutIndex: i, payout, held });
    }
    return out;
  }

  /** Closes the position at the mark less its committed spread, paid to the same one-time address. */
  async close(payout: WalletKeys): Promise<{ jobId: string | null; outcome: CloseOutcome; takerOut: bigint; tx: Hex | null }> {
    return this.withReprove(async () => {
      const held = await this.pairFor(payout);
      if (!held) throw new Error("no open position on this address");
      const m = await this.market(held.pair.market);
      if (m.mark === null || !m.markFresh) throw new Error(`ORACLE_STALE: market ${held.pair.market} has no fresh mark`);
      const w = closeWitness({
        pair: held.pair, leafIndex: held.leafIndex, deployment: this.o.deploymentId, tree: this.tree, mode: CLOSE_TAKER, mark: BigInt(m.mark), scale: BigInt(m.scale), fundingIndex: BigInt(m.funding.index),
        sk: payout.sk, feeBps: BigInt(m.takerFeeBps), feeTo: this.o.keys.feeTo,
      });
      this.o.log("  proving the close on this machine");
      const proof = await (await this.o.provers.get("close_pair")).prove(w.inputs);
      if (this.o.dryRun) {
        this.o.log("  (dry run) proof made, not sent to the relayer");
        return { jobId: null, outcome: w.outcome, takerOut: w.takerOut, tx: null };
      }
      const jobId = await this.submit("closePair", relayBody(proof.proof, w.publicInputs));
      const tx = await this.waitJob(jobId);
      return { jobId, outcome: w.outcome, takerOut: w.takerOut, tx };
    });
  }
}
