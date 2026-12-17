import { readFileSync } from "node:fs";
import { checkTradeReceipt, competitionStatement, Prover, type CompiledCircuit, type TradeReceiptFailure } from "@rooq/private-sdk";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { requireBearer } from "./analytics-auth";
import type { CompetitionStore, Entry } from "./competition-store";
import { ServiceError } from "./errors";
import { json, readJson, type Route } from "./http";
import type { Logger } from "./log";

/**
 * A trading competition run on zero-knowledge trade receipts (internal/engineering/zk-receipts/design.md). Entrants send a
 * receipt made for this competition and their X handle; this checks the proof against the circuit in this release, the
 * tree root against the chain's pool, the handle binding and the window, then keeps the result. Positions, addresses and
 * close transactions never reach this server.
 *
 * Score: each entrant's best single trade by return on margin. Receipts are unlinkable, so an entrant always chooses which
 * trades to show; ranking on the best one states that plainly instead of pretending an average is complete.
 */
export interface CompetitionChain {
  readonly chainId: number;
  readonly name: string;
  readonly deploymentId: bigint;
  readonly pool: Address;
  readonly rpcUrl: string;
  /** First tree leaf of the window: the pool's queueLength when the competition started. */
  readonly minLeaf: bigint;
  /** Smallest margin a trade needs to count, in the collateral's units. */
  readonly minMargin: bigint;
}

export interface CompetitionConfig {
  readonly id: string;
  readonly title: string;
  readonly startsAt: number;
  readonly endsAt: number;
  /** The X post entrants quote with their result. Optional, so a round can open before the post goes out. */
  readonly postUrl: string | null;
  readonly chains: readonly CompetitionChain[];
}

const ID = /^[a-z0-9-]{1,32}$/;
const HANDLE = /^@?[A-Za-z0-9_]{1,15}$/;
const X_POST = /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/;

function fail(message: string): never {
  throw new Error(`COMPETITION_CONFIG: ${message}`);
}

/** Parses COMPETITION_CONFIG (JSON). Unset means no competition is running. */
export function parseCompetitionConfig(raw: string | undefined): CompetitionConfig | null {
  if (!raw?.trim()) return null;
  const c = JSON.parse(raw) as Record<string, unknown>;
  const id = typeof c.id === "string" && ID.test(c.id) ? c.id : fail("id must be 1-32 lowercase letters, digits or hyphens");
  const title = typeof c.title === "string" && c.title.length <= 80 ? c.title : fail("title is required, at most 80 characters");
  const startsAt = typeof c.startsAt === "string" ? Date.parse(c.startsAt) / 1000 : NaN;
  const endsAt = typeof c.endsAt === "string" ? Date.parse(c.endsAt) / 1000 : NaN;
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) fail("startsAt and endsAt must be ISO times, end after start");
  const postUrl = c.postUrl === undefined || c.postUrl === null ? null : typeof c.postUrl === "string" && X_POST.test(c.postUrl) ? c.postUrl : fail("postUrl must be an x.com status link");
  if (!Array.isArray(c.chains) || c.chains.length === 0) fail("chains must list at least one chain");
  const chains = (c.chains as Record<string, unknown>[]).map((x, i) => {
    const where = `chains[${i}]`;
    if (typeof x.chainId !== "number" || typeof x.name !== "string" || typeof x.deploymentId !== "string" || typeof x.pool !== "string" || typeof x.rpcUrl !== "string") fail(`${where} needs chainId, name, deploymentId, pool, rpcUrl`);
    if (!/^0x[0-9a-fA-F]{40}$/.test(x.pool)) fail(`${where}.pool is not an address`);
    if (!/^\d+$/.test(String(x.minLeaf)) || !/^\d+$/.test(String(x.minMargin))) fail(`${where} needs integer minLeaf and minMargin`);
    return {
      chainId: x.chainId, name: x.name, deploymentId: BigInt(x.deploymentId), pool: x.pool as Address, rpcUrl: x.rpcUrl,
      minLeaf: BigInt(String(x.minLeaf)), minMargin: BigInt(String(x.minMargin)),
    };
  });
  if (new Set(chains.map((x) => x.chainId)).size !== chains.length) fail("each chain may appear once");
  return { id, title, startsAt, endsAt, postUrl, chains };
}

export function normalizeHandle(raw: unknown): string {
  if (typeof raw !== "string" || !HANDLE.test(raw.trim())) throw new ServiceError(400, "INVALID_REQUEST", "Give your X handle: 1 to 15 letters, digits or underscores.", false);
  return raw.trim().replace(/^@/, "").toLowerCase();
}

const REFUSALS: Record<TradeReceiptFailure | "MARGIN_TOO_SMALL" | "RETURN_HIDDEN" | "MARGIN_HIDDEN" | "CLOSED" | "NOT_STARTED" | "UNKNOWN_CHAIN" | "ALREADY_ENTERED", string> = {
  MALFORMED: "That isn't a Rooq trade receipt, or the file was edited.",
  OTHER_DEPLOYMENT: "That receipt is for a deployment this competition doesn't include.",
  UNKNOWN_ROOT: "That receipt points at a tree state the pool never had.",
  BAD_PROOF: "The proof doesn't hold.",
  WRONG_STATEMENT: "That receipt was made for another handle or competition. Make it again from the competition page with your handle.",
  OUTSIDE_WINDOW: "That trade isn't inside this competition's window.",
  MARGIN_TOO_SMALL: "That trade's margin is below this competition's minimum.",
  RETURN_HIDDEN: "The receipt has to show the return on margin.",
  MARGIN_HIDDEN: "The receipt has to show the margin, so the minimum can be checked.",
  CLOSED: "Entries for this competition are closed.",
  NOT_STARTED: "This competition hasn't started yet.",
  UNKNOWN_CHAIN: "That receipt is for a chain this competition doesn't include.",
  ALREADY_ENTERED: "That trade is already entered.",
};

const POOL = parseAbi(["function rootSeqOf(bytes32 root) view returns (uint256)"]);

export interface Standing {
  readonly rank: number;
  readonly handle: string;
  /** The ranking score: the average return on margin of the entrant's best entries, pulled toward zero when they have few. */
  readonly scoreBps: number;
  readonly avgReturnBps: number;
  readonly bestReturnBps: number;
  readonly trades: number;
  readonly wins: number;
  /** Whether the entrant has entered enough trades to win a prize. */
  readonly eligible: boolean;
  readonly chainId: number;
  readonly enteredAt: number;
}

/**
 * Ranking rules. One trade can't carry the board: each return counts up to SCORE_CAP_BPS, and the average is shrunk
 * toward zero as if every entrant had PRIOR_TRADES extra flat trades, so a steady record over many trades beats one lucky
 * one. Receipts are unlinkable and entrants pick which trades to enter, so wins and averages describe entered trades only.
 */
export const SCORE_CAP_BPS = 10_000;
export const PRIOR_TRADES = 3;
export const MIN_TRADES_FOR_PRIZE = 3;
/**
 * Only an entrant's best entries count. A handle is plain text, so anyone can enter their own losing trades under someone
 * else's handle; counting the best entries means extra entries can never lower a score.
 */
export const COUNTED_TRADES = 10;

/** The entries that count toward a score: the best COUNTED_TRADES by return. */
export function countedReturns(returnsBps: readonly number[]): number[] {
  return [...returnsBps].sort((a, b) => b - a).slice(0, COUNTED_TRADES);
}

export function scoreOf(returnsBps: readonly number[]): number {
  const sum = returnsBps.reduce((total, r) => total + Math.min(r, SCORE_CAP_BPS), 0);
  return Math.round(sum / (returnsBps.length + PRIOR_TRADES));
}

/** Prize-eligible entrants first, then by score, then by trades entered; a tie goes to whoever entered first. */
export function standings(entries: readonly Entry[]): Standing[] {
  const byHandle = new Map<string, Entry[]>();
  for (const e of entries) byHandle.set(e.handle, [...(byHandle.get(e.handle) ?? []), e]);
  return [...byHandle.values()]
    .map((list) => {
      const returns = countedReturns(list.map((e) => e.returnBps));
      const best = list.reduce((a, b) => (b.returnBps > a.returnBps ? b : a));
      return {
        handle: best.handle, scoreBps: scoreOf(returns), avgReturnBps: Math.round(returns.reduce((a, b) => a + b, 0) / returns.length),
        bestReturnBps: best.returnBps, trades: list.length, wins: list.filter((e) => e.returnBps > 0).length, eligible: list.length >= MIN_TRADES_FOR_PRIZE,
        chainId: best.chainId, enteredAt: Math.min(...list.map((e) => e.createdAt)),
      };
    })
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.scoreBps - a.scoreBps || b.trades - a.trades || a.enteredAt - b.enteredAt)
    .map((s, i) => ({ rank: i + 1, ...s }));
}

export interface CompetitionDeps {
  readonly config: CompetitionConfig;
  readonly store: CompetitionStore;
  readonly log: Logger;
  /** The trade_receipt circuit this release was built with. */
  readonly circuitPath: string;
  readonly now?: () => number;
  /** Tests swap these; the service reads the chain and runs bb. */
  readonly rootKnown?: (chain: CompetitionChain, root: bigint) => Promise<boolean>;
  readonly verifyProof?: (proof: Uint8Array, publicInputs: readonly string[]) => Promise<boolean>;
}

const ENTRY_MAX_BYTES = 64 * 1024;

export function competitionRoutes(d: CompetitionDeps, adminToken: string | null): Route[] {
  const now = d.now ?? (() => Math.floor(Date.now() / 1000));
  const clients = new Map(d.config.chains.map((c) => [c.chainId, createPublicClient({ transport: http(c.rpcUrl, { timeout: 10_000, retryCount: 1 }) })]));
  const rootKnown = d.rootKnown ?? (async (c: CompetitionChain, root: bigint) => (await clients.get(c.chainId)!.readContract({ address: c.pool, abi: POOL, functionName: "rootSeqOf", args: [`0x${root.toString(16).padStart(64, "0")}`] })) !== 0n);
  let prover: Promise<Prover> | null = null;
  const verifyProof = d.verifyProof ?? (async (proof: Uint8Array, publicInputs: readonly string[]) => {
    prover ??= Prover.create(JSON.parse(readFileSync(d.circuitPath, "utf8")) as CompiledCircuit, 1);
    return (await prover).verify({ proof, publicInputs: [...publicInputs] });
  });
  const refuse = (reason: keyof typeof REFUSALS, status = 422): never => {
    throw new ServiceError(status, "INVALID_REQUEST", REFUSALS[reason], false, { reason });
  };
  const base = `/v1/competition/${d.config.id}`;
  const routes: Route[] = [
    {
      method: "GET",
      pattern: base,
      perMinute: 120,
      handler: () => json({
        id: d.config.id, title: d.config.title, startsAt: d.config.startsAt, endsAt: d.config.endsAt, postUrl: d.config.postUrl, scoring: "average-return-on-margin",
        chains: d.config.chains.map((c) => ({ chainId: c.chainId, name: c.name, deploymentId: c.deploymentId.toString(), minLeaf: Number(c.minLeaf), minMargin: c.minMargin.toString() })),
      }),
    },
    {
      method: "GET",
      pattern: `${base}/leaderboard`,
      perMinute: 240,
      handler: () => json({ id: d.config.id, updatedAt: now(), standings: standings(d.store.entries(d.config.id)) }),
    },
    {
      method: "POST",
      pattern: `${base}/entries`,
      perMinute: 20,
      handler: async ({ req }) => {
        const t = now();
        if (t < d.config.startsAt) return refuse("NOT_STARTED", 409);
        if (t > d.config.endsAt) return refuse("CLOSED", 409);
        const body = await readJson(req, ENTRY_MAX_BYTES);
        const handle = normalizeHandle(body.handle);
        const receipt = body.receipt as { chainId?: unknown } | undefined;
        const chain = d.config.chains.find((c) => c.chainId === receipt?.chainId) ?? refuse("UNKNOWN_CHAIN");
        const checked = await checkTradeReceipt(body.receipt, {
          chainId: chain.chainId, deploymentId: chain.deploymentId, statement: competitionStatement(d.config.id, handle), minLeaf: chain.minLeaf,
          rootKnown: (root) => rootKnown(chain, root), verifyProof,
        });
        if (!checked.ok) return refuse(checked.reason);
        const r = checked.result;
        if (r.returnBps === null) return refuse("RETURN_HIDDEN");
        if (r.margin === null) return refuse("MARGIN_HIDDEN");
        if (r.margin < chain.minMargin) return refuse("MARGIN_TOO_SMALL");
        const added = d.store.add({
          receiptNf: `0x${r.receiptNullifier.toString(16).padStart(64, "0")}`, competition: d.config.id, handle, chainId: chain.chainId, returnBps: Number(r.returnBps),
          margin: r.margin.toString(), pnl: r.pnl?.toString() ?? null, market: r.market?.toString() ?? null, receipt: JSON.stringify(body.receipt), createdAt: t,
        });
        if (!added) return refuse("ALREADY_ENTERED", 409);
        d.log.info("competition_entry", { competition: d.config.id, chainId: chain.chainId, returnBps: Number(r.returnBps) });
        return json({ entered: true, returnBps: Number(r.returnBps), standing: standings(d.store.entries(d.config.id)).find((s) => s.handle === handle) ?? null }, 201);
      },
    },
  ];
  if (adminToken) {
    routes.push({
      method: "GET",
      pattern: `/v1/admin/competition`,
      perMinute: 120,
      handler: ({ req }) => {
        requireBearer(req, adminToken);
        return json({ id: d.config.id, standings: standings(d.store.entries(d.config.id)), entries: d.store.entries(d.config.id).map(({ receipt: _r, ...e }) => e) });
      },
    });
  }
  return routes;
}
