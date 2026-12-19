/**
 * Serves only public chain data to wallets (ADR-P01, PRIV-01): ciphertexts, commitments, roots and Merkle paths, spent
 * status, market parameters and funding. It holds no keys, decrypts nothing and keeps no per-client state. Lookups
 * tied to a wallet's own secrets go in POST bodies, so a nullifier never appears in a URL or an access log.
 */
import { intEnv, PORTS } from "../lib/config";
import { json, fromParam, limitParam, readJson, type Route } from "../lib/http";
import { badRequest, ServiceError } from "../lib/errors";
import type { ChainContext } from "../lib/chain";
import { runService, type ServiceContext } from "../lib/service";
import { toHex32 } from "@rooq/private-sdk";
import { FoldedRatios } from "../lib/folded-ratios";
import { lastGood } from "../lib/last-good";
import { PublicIndex } from "../lib/public-index";
import { forwardQuote } from "../lib/quote-proxy";
import { ALL_FUNDING_LIMIT, allFundingPage, fundingView, wantsCompact } from "../lib/funding-view";
import { CHUNK_KINDS, HistoryChunks, IMMUTABLE, type ChunkKind } from "../lib/history-chunks";
import type { Hex } from "viem";

const PAGE_LIMIT = 512;
/**
 * Market views read the chain and every visitor polls them, so one read serves everyone for `ttlMs`. Over its rate limit
 * the public RPC refuses every request for 60 seconds; `staleMs` covers that. Each view carries its own price time.
 */
const MARKETS_CACHE = { ttlMs: 2_000, staleMs: 90_000 };
const PUBLIC_EVENTS_LIMIT = 5_000;
const BATCH_LIMIT = 256;
/** /v1/claims/ratio reads the chain for every delta nobody asked about recently, so its batch and rate are much smaller. */
const RATIO_BATCH_LIMIT = 32;
const RATIO_PER_MINUTE = 120;
const READ_PER_MINUTE = 600;
const QUOTE_PER_MINUTE = Number(process.env.SPOT_QUOTE_PER_MINUTE ?? 30);
const quoteUrls = (process.env.SPOT_QUOTE_URLS ?? `http://127.0.0.1:${PORTS.coordinator},http://127.0.0.1:${PORTS.riskA},http://127.0.0.1:${PORTS.riskB}`).split(",").map((u) => u.trim().replace(/\/+$/, "")).filter((u) => u !== "");

function hex32List(body: Record<string, unknown>, key: string, limit = BATCH_LIMIT): Hex[] {
  const list = body[key];
  if (!Array.isArray(list) || list.length === 0 || list.length > limit) throw badRequest(`${key} must be an array of 1 to ${limit} entries.`);
  return list.map((v, i) => {
    if (typeof v !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw badRequest(`${key}[${i}] must be a 32-byte hex string.`);
    return v.toLowerCase() as Hex;
  });
}

async function marketView(chain: ChainContext, ledgerEpochs: number, id: bigint): Promise<unknown> {
  const m = chain.market(id);
  if (!m) return null;
  const [funding, price, count, opens, policy] = await Promise.all([chain.funding(id), chain.price(m), chain.oiDeltaCount(id), chain.pendingOpens(id), chain.marketPolicy(id)]);
  return {
    market: id, asset: m.asset, feedId: m.feedId, scale: m.scale, imrWad: m.imrWad, mmrWad: m.mmrWad, penaltyBps: m.penaltyBps, maxFundingPerHourWad: m.maxFundingPerHourWad,
    takerFeeBps: m.takerFeeBps, maxOiUsdWad: m.maxOiUsdWad, maxPairSize: m.maxPairSize, maxCloseSpreadBps: m.maxCloseSpreadBps,
    funding: { index: funding.index, lastEpoch: funding.lastEpoch, head: toHex32(funding.head), consumed: funding.consumed, epochs: ledgerEpochs, bondUsed: funding.bondUsed },
    bond: policy.bond,
    closeOnly: policy.closeOnly,
    oiDeltaCount: count,
    deltasPending: count - funding.consumed,
    // What open_pair takes as oi_pending: only unfolded opens count, each at the maximum pair size (#7).
    oiPending: opens * m.maxPairSize,
    mark: price.fresh ? price.price : 0n,
    markFresh: price.fresh,
    markUpdatedAt: price.updatedAt,
  };
}

function buildRoutes(ctx: ServiceContext, index: PublicIndex): Route[] {
  const { chain, ledger } = ctx;
  const marketsBody = lastGood(async () => {
    const ids = chain.markets.map((m) => m.id);
    const views = await Promise.all(ids.map((id) => marketView(chain, ledger.funding.filter((e) => e.market === id).length, id)));
    return { body: { markets: views }, byId: new Map(ids.map((id, i) => [id, views[i]])) };
  }, MARKETS_CACHE);
  const poolsBody = lastGood(async () => {
    await chain.refreshProtocolShares();
    const pools = await Promise.all(chain.spotPools.map(async (p) => {
      const head = await chain.spotHead(p.id);
      return { id: p.id, token0: toHex32(p.token0), token1: toHex32(p.token1), feeBps: p.feeBps, protocolBps: p.protocolBps, seeded: head !== 0n, head: toHex32(head), updates: ledger.spotUpdates.filter((u) => u.pool === p.id).length };
    }));
    return { spot: chain.spot, pools, syncedBlock: ledger.syncedBlock };
  }, MARKETS_CACHE);
  const folded = new FoldedRatios((d) => chain.read<bigint>("foldedRatioPlusOne", [d]), { foldedTtlMs: 600_000, unfoldedTtlMs: 15_000, maxEntries: 50_000, concurrency: 4 });
  const after = <T extends { block: bigint }>(rows: readonly T[], from: bigint): T[] => {
    let i = rows.length;
    while (i > 0 && rows[i - 1]!.block >= from) i--;
    return rows.slice(i, i + PUBLIC_EVENTS_LIMIT);
  };
  const page = <T extends { leafIndex: number }>(rows: readonly T[], from: number, limit: number, view: (row: T) => unknown): unknown => {
    let i = rows.findIndex((r) => r.leafIndex >= from);
    if (i < 0) i = rows.length;
    const items = rows.slice(i, i + limit);
    return { items: items.map(view), nextFrom: items.length === limit ? items[items.length - 1]!.leafIndex + 1 : null, syncedBlock: ledger.syncedBlock };
  };
  const chunks = new HistoryChunks(() => ({ records: ledger.records, deposits: ledger.deposits, processed: ledger.processed, syncedBlock: ledger.syncedBlock, reorgs: ledger.reorgs, leaf: (i) => ledger.tree.leaf(i) }));
  const syncView = (): Record<string, unknown> => ({
    syncedBlock: ledger.syncedBlock, head: ledger.head, lagBlocks: ledger.syncedBlock === null ? null : ledger.head - ledger.syncedBlock,
    processed: ledger.processed, queueLength: ledger.queueLength, root: toHex32(ledger.root), rootSeq: ledger.rootSeq, reorgs: ledger.reorgs,
  });
  return [
    { method: "GET", pattern: "/v1/sync", perMinute: READ_PER_MINUTE, handler: () => json(syncView()) },
    {
      // Everything a page needs that anyone can read on chain, after block `from`, in one response. `pricesSince` is a unix time.
      method: "GET", pattern: "/v1/public", perMinute: READ_PER_MINUTE,
      handler: ({ url }) => {
        const fromRaw = url.searchParams.get("from") ?? "0";
        const sinceRaw = url.searchParams.get("pricesSince") ?? "0";
        if (!/^\d{1,12}$/.test(fromRaw) || !/^\d{1,12}$/.test(sinceRaw)) throw badRequest("from and pricesSince must be integers.");
        const from = BigInt(fromRaw);
        const since = Number(sinceRaw);
        const spent = after(ledger.spent, from);
        const capped = spent.length === PUBLIC_EVENTS_LIMIT;
        return json({
          head: ledger.head, headTime: index.headTime, syncedBlock: ledger.syncedBlock, reorgs: ledger.reorgs,
          nextFrom: capped ? spent.at(-1)!.block : ledger.syncedBlock === null ? from : ledger.syncedBlock + 1n,
          tokens: index.tokens,
          spent: spent.map((e) => ({ nullifier: e.nullifier, block: e.block, tx: e.tx })),
          exits: after(ledger.exits, from).map((e) => ({ nullifier: e.nullifier, matureAt: e.matureAt, block: e.block })),
          ends: after(ledger.ends, from).map((e) => ({ nullifier: e.nullifier, kind: e.kind, market: e.market, mark: e.mark, mode: e.mode, block: e.block, tx: e.tx })),
          unshields: after(ledger.unshields, from).map((e) => ({ asset: e.asset, recipient: e.recipient, amount: e.amount, block: e.block, tx: e.tx })),
          prices: Object.fromEntries(chain.markets.map((m) => [m.id.toString(), index.prices(m.id, since)])),
        });
      },
    },
    {
      // Finished history in fixed blocks every wallet shares, cacheable for good: see lib/history-chunks.ts.
      method: "GET", pattern: "/v1/history/:kind/:chunk", perMinute: READ_PER_MINUTE,
      handler: ({ params, url }) => {
        const kind = params.kind ?? "";
        const chunkRaw = params.chunk ?? "";
        const reorgsRaw = url.searchParams.get("r") ?? "";
        if (!(CHUNK_KINDS as readonly string[]).includes(kind)) throw badRequest("kind must be records, deposits or leaves.");
        if (!/^\d{1,6}$/.test(chunkRaw) || !/^\d{1,9}$/.test(reorgsRaw)) throw badRequest("chunk and r must be integers.");
        const result = chunks.get(kind as ChunkKind, Number(chunkRaw), Number(reorgsRaw));
        if (!result.ok) return json({ reasonCode: result.reason, message: "This block of history isn't final yet." }, result.status);
        return new Response(result.body, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": IMMUTABLE } });
      },
    },
    { method: "GET", pattern: "/v1/deployment", perMinute: READ_PER_MINUTE, handler: () => json(chain.deploymentView()) },
    {
      method: "GET", pattern: "/v1/records", perMinute: READ_PER_MINUTE,
      handler: ({ url }) => json(page(ledger.records, fromParam(url), limitParam(url, 128, PAGE_LIMIT), (r) => ({ leafIndex: r.leafIndex, kind: r.kind, commitment: toHex32(r.commitment), ciphertext: r.ciphertext.map(toHex32), block: r.block }))),
    },
    {
      method: "GET", pattern: "/v1/deposits", perMinute: READ_PER_MINUTE,
      handler: ({ url }) => json(page(ledger.deposits, fromParam(url), limitParam(url, 128, PAGE_LIMIT), (d) => ({ leafIndex: d.leafIndex, asset: toHex32(d.asset), amount: d.amount, inner: toHex32(d.inner), block: d.block }))),
    },
    {
      // Paging the leaves lets a wallet build its own tree, so the server never learns which leaf the wallet cares about.
      method: "GET", pattern: "/v1/tree/leaves", perMinute: READ_PER_MINUTE,
      handler: ({ url }) => {
        const from = fromParam(url);
        const limit = limitParam(url, 256, PAGE_LIMIT);
        const end = Math.min(from + limit, ledger.processed);
        const leaves: Hex[] = [];
        for (let i = from; i < end; i++) leaves.push(toHex32(ledger.tree.leaf(i) ?? 0n));
        return json({ from, leaves, processed: ledger.processed, root: toHex32(ledger.root), syncedBlock: ledger.syncedBlock });
      },
    },
    {
      method: "GET", pattern: "/v1/tree/path/:index", perMinute: READ_PER_MINUTE,
      handler: ({ params }) => {
        const raw = params.index ?? "";
        if (!/^\d{1,12}$/.test(raw) || Number(raw) >= ledger.processed) throw badRequest("index must be a processed leaf index.");
        return json({ index: Number(raw), path: ledger.tree.path(Number(raw)).map(toHex32), root: toHex32(ledger.root) });
      },
    },
    {
      method: "POST", pattern: "/v1/nullifiers", perMinute: READ_PER_MINUTE,
      handler: async ({ req }) => {
        const nfs = hex32List(await readJson(req, 64 * 1024), "nullifiers");
        return json({ spent: nfs.map((nf) => ledger.consumption(nf) !== undefined), syncedBlock: ledger.syncedBlock });
      },
    },
    {
      method: "POST", pattern: "/v1/exits", perMinute: READ_PER_MINUTE,
      handler: async ({ req }) => {
        const nfs = hex32List(await readJson(req, 64 * 1024), "nullifiers");
        return json({ exits: nfs.map((nf) => { const e = ledger.exits.find((x) => x.nullifier === nf); return e ? { matureAt: e.matureAt } : null; }), syncedBlock: ledger.syncedBlock });
      },
    },
    {
      method: "POST", pattern: "/v1/claims/ratio", perMinute: RATIO_PER_MINUTE,
      handler: async ({ req }) => {
        const deltas = hex32List(await readJson(req, 64 * 1024), "deltaCommitments", RATIO_BATCH_LIMIT);
        return json({ ratios: await folded.ratios(deltas) });
      },
    },
    {
      method: "GET", pattern: "/v1/spot/pools", perMinute: READ_PER_MINUTE,
      handler: async () => json(await poolsBody()),
    },
    {
      // The read API holds no key, so the quote comes from a service that does. Coordinator first, then the risk workers (REC-06).
      method: "POST", pattern: "/v1/spot/quote", perMinute: QUOTE_PER_MINUTE,
      handler: async ({ req, client }) => {
        const body = await req.text();
        if (body.length > 4_096) throw new ServiceError(413, "BODY_TOO_LARGE", "Request body is too large.", false);
        return forwardQuote(quoteUrls, body, client);
      },
    },
    { method: "GET", pattern: "/v1/markets", perMinute: READ_PER_MINUTE, handler: async () => json((await marketsBody()).body) },
    {
      method: "GET", pattern: "/v1/markets/:id", perMinute: READ_PER_MINUTE,
      handler: async ({ params }) => {
        if (!/^\d{1,4}$/.test(params.id ?? "")) throw badRequest("market id must be an integer.");
        const view = (await marketsBody()).byId.get(BigInt(params.id ?? "0"));
        return view === undefined ? json({ reasonCode: "UNKNOWN_MARKET", message: "Unknown market." }, 404) : json(view);
      },
    },
    {
      // Every market's funding history in one paged list, so a first visit makes one request instead of one per market.
      method: "GET", pattern: "/v1/funding", perMinute: READ_PER_MINUTE,
      handler: ({ url }) => json({ ...allFundingPage(ledger.funding, fromParam(url), limitParam(url, ALL_FUNDING_LIMIT, ALL_FUNDING_LIMIT)), reorgs: ledger.reorgs }),
    },
    {
      method: "GET", pattern: "/v1/markets/:id/funding", perMinute: READ_PER_MINUTE,
      handler: ({ params, url }) => {
        if (!/^\d{1,4}$/.test(params.id ?? "")) throw badRequest("market id must be an integer.");
        const market = BigInt(params.id ?? "0");
        const events = ledger.funding.filter((e) => e.market === market);
        const items = events.slice(fromParam(url), fromParam(url) + limitParam(url, 256, PAGE_LIMIT));
        const compact = wantsCompact(url);
        return json({ market, total: events.length, items: items.map((e) => fundingView(e, compact)) });
      },
    },
  ];
}

await runService({
  name: "read-api",
  port: intEnv(process.env, "PORT", PORTS.readApi, 1),
  init(ctx) {
    ctx.liveness.details = {};
    const index = new PublicIndex(ctx.chain, ctx.log);
    return {
      routes: buildRoutes(ctx, index),
      async tick() {
        await index.refresh(ctx.ledger.head);
        ctx.liveness.backlog = { blocksBehind: ctx.ledger.syncedBlock === null ? 0 : Number(ctx.ledger.head - ctx.ledger.syncedBlock) };
      },
    };
  },
});
