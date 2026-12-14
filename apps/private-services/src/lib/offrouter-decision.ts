/**
 * The agent's decision step, run on OffRouter's private inference. The model sees only public market data (marks and
 * funding from the read API) and answers with one JSON trade. The answer is checked and clamped to testnet limits
 * before it reaches the wallet, and the call's receipt id is kept so anyone can check the answer came from the enclave.
 * Keys, notes and balances never go to the model.
 */
import { requiredMargin, type MarketView, type TradeDecision } from "./agent-wallet";
import type { Decide } from "./agent-run";
import { inspectQuoteText } from "wormhole-x402/quotetext";

const WAD = 10n ** 18n;

export const OFFROUTER_BASE_URL = "https://offrouter.org/v1";
export const OFFROUTER_DEFAULT_MODEL = "locksley-27b";

export interface DecisionLimits {
  /** Largest position value the agent may open, in collateral units. */
  readonly maxNotional: bigint;
  /** Smallest position value worth opening, in collateral units. */
  readonly minNotional: bigint;
  readonly maxLeverage: number;
  readonly minLeverage: number;
}

/** What the model must return. Size is a decimal in the market's asset; leverage is a plain number. */
export interface ModelDecision {
  readonly market: string;
  readonly side: "long" | "short";
  readonly size: string;
  readonly leverage: number;
  readonly reason: string;
}

export interface OffRouterCall {
  readonly model: string;
  readonly receiptIds: readonly string[];
  readonly receiptUrl: string | null;
  readonly raw: string;
  readonly decision: ModelDecision;
}

export class DecisionRefused extends Error {
  override readonly name = "DecisionRefused";
}

export interface PromptMarket {
  readonly symbol: string;
  readonly mark: string;
  readonly fundingIndex: string;
  readonly fundingEpochs: number;
  readonly maxLeverage: number;
}

const decimal18 = (v: bigint, places = 4): string => {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const frac = ((abs % WAD) * 10n ** BigInt(places)) / WAD;
  return `${neg ? "-" : ""}${abs / WAD}.${frac.toString().padStart(places, "0")}`;
};

/** Leverage the market's initial margin allows, before fees. */
const marketMaxLeverage = (m: MarketView): number => {
  const imr = Number(BigInt(m.imrWad)) / 1e18;
  return imr > 0 ? Math.floor((1 / imr) * 10) / 10 : 1;
};

/** The public facts the model is given, one per tradable market. Nothing about the agent's own funds. */
export function promptMarkets(markets: readonly MarketView[], symbolOf: (market: bigint) => string): PromptMarket[] {
  return markets
    .filter((m) => m.mark !== null && m.markFresh && !m.closeOnly)
    .map((m) => ({
      symbol: symbolOf(BigInt(m.market)),
      mark: decimal18(BigInt(m.mark!), 2),
      fundingIndex: m.funding.index,
      fundingEpochs: m.funding.epochs,
      maxLeverage: marketMaxLeverage(m),
    }));
}

export function buildMessages(markets: readonly PromptMarket[], limits: DecisionLimits, collateral: string, collateralDecimals: number): { role: "system" | "user"; content: string }[] {
  const usd = (v: bigint): string => (Number(v) / 10 ** collateralDecimals).toFixed(2);
  return [
    {
      role: "system",
      content:
        "You are the decision step of a trading agent on a testnet with test funds only; nothing here is real money or advice. " +
        "Pick exactly one perpetual trade from the markets given, using the marks, funding and anything you know about these assets right now. " +
        "Reply with one JSON object and nothing else, no code fence: " +
        '{"market": "<symbol from the list>", "side": "long" or "short", "size": "<decimal amount of the asset>", "leverage": <number>, "reason": "<one sentence, under 160 characters>"}. ' +
        `Keep the position value (size times mark) between ${usd(limits.minNotional)} and ${usd(limits.maxNotional)} ${collateral}, and leverage between ${limits.minLeverage} and ${limits.maxLeverage}.`,
    },
    { role: "user", content: `Markets now:\n${JSON.stringify(markets, null, 1)}` },
  ];
}

/** Pulls the first JSON object out of a reply, ignoring any reasoning block or code fence around it. */
export function extractJson(text: string): unknown {
  const body = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "");
  const start = body.indexOf("{");
  if (start < 0) throw new DecisionRefused(`the model gave no JSON decision: ${text.slice(0, 200)}`);
  let depth = 0;
  for (let i = start; i < body.length; i++) {
    if (body[i] === "{") depth++;
    else if (body[i] === "}" && --depth === 0) {
      try {
        return JSON.parse(body.slice(start, i + 1));
      } catch {
        throw new DecisionRefused(`the model's JSON doesn't parse: ${body.slice(start, i + 1).slice(0, 200)}`);
      }
    }
  }
  throw new DecisionRefused(`the model's JSON is cut off: ${text.slice(0, 200)}`);
}

export function readModelDecision(value: unknown): ModelDecision {
  if (typeof value !== "object" || value === null) throw new DecisionRefused("the decision isn't an object");
  const v = value as Record<string, unknown>;
  const side = typeof v.side === "string" ? v.side.trim().toLowerCase() : "";
  if (side !== "long" && side !== "short") throw new DecisionRefused(`side must be long or short, got ${String(v.side)}`);
  if (typeof v.market !== "string" || v.market.trim() === "") throw new DecisionRefused("market is missing");
  const size = typeof v.size === "number" ? String(v.size) : typeof v.size === "string" ? v.size.trim() : "";
  if (!/^\d+(\.\d+)?$/.test(size)) throw new DecisionRefused(`size must be a positive decimal, got ${String(v.size)}`);
  const leverage = typeof v.leverage === "number" ? v.leverage : typeof v.leverage === "string" ? Number(v.leverage) : NaN;
  if (!Number.isFinite(leverage) || leverage <= 0) throw new DecisionRefused(`leverage must be a positive number, got ${String(v.leverage)}`);
  const reason = typeof v.reason === "string" ? v.reason.trim().slice(0, 240) : "";
  return { market: v.market.trim(), side, size, leverage, reason };
}

const toWad = (text: string): bigint => {
  const [whole = "0", frac = ""] = text.split(".");
  return BigInt(whole) * WAD + BigInt(frac.slice(0, 18).padEnd(18, "0"));
};

/**
 * Turns the model's answer into a trade the wallet can place: the market must be one offered, and size and leverage are
 * clamped into the testnet limits and the market's own caps. Clamping is logged in the reason so the recording shows it.
 */
export function toTradeDecision(d: ModelDecision, markets: readonly MarketView[], symbolOf: (market: bigint) => string, limits: DecisionLimits): TradeDecision {
  const m = markets.find((x) => symbolOf(BigInt(x.market)).toLowerCase() === d.market.toLowerCase());
  if (!m || m.mark === null || !m.markFresh || m.closeOnly) throw new DecisionRefused(`the model picked ${d.market}, which isn't open for trading right now`);
  const mark = BigInt(m.mark);
  const scale = BigInt(m.scale);
  const notes: string[] = [];

  const leverageCap = Math.min(limits.maxLeverage, marketMaxLeverage(m));
  let leverage = d.leverage;
  if (leverage > leverageCap) {
    leverage = leverageCap;
    notes.push(`leverage capped at ${leverageCap}x`);
  } else if (leverage < limits.minLeverage) {
    leverage = limits.minLeverage;
    notes.push(`leverage raised to ${limits.minLeverage}x`);
  }

  let size = toWad(d.size);
  const notionalOf = (s: bigint): bigint => (s * mark) / WAD / scale;
  if (notionalOf(size) > limits.maxNotional) {
    size = (limits.maxNotional * scale * WAD) / mark;
    notes.push("size cut to the testnet limit");
  } else if (notionalOf(size) < limits.minNotional) {
    size = (limits.minNotional * scale * WAD + mark - 1n) / mark;
    notes.push("size raised to the minimum");
  }
  const maxPair = BigInt(m.maxPairSize);
  if (maxPair > 0n && size > maxPair) {
    size = maxPair;
    notes.push("size cut to the market's pair limit");
  }
  if (size <= 0n) throw new DecisionRefused("the size rounds to zero");

  const leverageX10 = BigInt(Math.max(10, Math.round(leverage * 10)));
  const atLeverage = (notionalOf(size) * 10n) / leverageX10;
  const floor = requiredMargin(m, size, mark);
  const margin = ((atLeverage > floor ? atLeverage : floor) * 105n) / 100n;
  const reason = `${d.reason || "no reason given"}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  return { market: BigInt(m.market), isShort: d.side === "short", size, margin, reason };
}

export interface OffRouterDecisionOptions {
  readonly apiKey: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly limits: DecisionLimits;
  readonly symbolOf: (market: bigint) => string;
  readonly collateral: string;
  readonly collateralDecimals: number;
  readonly onCall?: (call: OffRouterCall) => void;
  readonly fetch?: typeof fetch;
}

export interface ChatResult {
  readonly content: string;
  readonly receiptIds: readonly string[];
  readonly receiptUrl: string | null;
}

/** One chat completion. Returns the text and the receipt ids from the response headers. */
export async function chat(
  doFetch: typeof fetch, base: string, apiKey: string, model: string, messages: { role: string; content: string }[], maxTokens: number,
): Promise<ChatResult> {
  const res = await doFetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.4, messages }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { message?: string; code?: string } };
  if (!res.ok) throw new Error(`OffRouter ${model} answered ${res.status}${body.error?.code ? ` ${body.error.code}` : ""}: ${body.error?.message ?? "no message"}`);
  const receiptIds = (res.headers.get("x-offrouter-receipts") ?? res.headers.get("x-offrouter-receipt") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const content = body.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) throw new DecisionRefused(`${model} returned no text; a reasoning model may have spent max_tokens=${maxTokens} thinking`);
  return { content, receiptIds, receiptUrl: res.headers.get("x-offrouter-receipt-url") };
}

export const HYBRID_READ_MODEL = OFFROUTER_DEFAULT_MODEL;
export const HYBRID_DECIDE_MODEL = "deepseek-v4.1-flash";

export function buildReadMessages(markets: readonly PromptMarket[]): { role: "system" | "user"; content: string }[] {
  return [
    {
      role: "system",
      content:
        "What is the latest news on the assets listed, this week? For stocks, use your stock news. " +
        "One short factual sentence per asset that has news, at most 100 words in all, plain text, no advice.",
    },
    { role: "user", content: `Assets: ${markets.map((m) => m.symbol).join(", ")}` },
  ];
}

export interface HybridDecisionOptions extends Omit<OffRouterDecisionOptions, "model" | "onCall"> {
  readonly readModel?: string;
  readonly decideModel?: string;
  readonly onRead?: (read: { model: string; summary: string; receiptIds: readonly string[] }) => void;
  readonly onCall?: (call: OffRouterCall) => void;
  /** Every read-guard verdict, clean or not, so a run can log what was checked. */
  readonly onGuard?: (guard: ReadGuardReport) => void;
}

export interface ReadGuardReport {
  readonly decision: "allow" | "refuse" | "abstain";
  /** Rule codes and severities only: the matched text is never echoed, so a log line can't carry the payload onward. */
  readonly findings: readonly { readonly code: string; readonly severity: string }[];
  readonly charsScanned: number;
}

/**
 * The read model is asked for this week's news, so its summary carries outside text into the prompt of the model that
 * picks the trade. Agent Wormhole's quote-text scanner (offline, no imports, no network) checks it first: a critical
 * finding or an unreadable summary stops the run before the second model sees it. It catches instruction overrides, not
 * persuasion, so the hard limits in toTradeDecision stay the real bound on what any answer can do.
 */
export function guardRead(summary: string): ReadGuardReport {
  const v = inspectQuoteText({ description: summary });
  return { decision: v.decision, findings: v.findings.map((f) => ({ code: f.code, severity: f.severity })), charsScanned: v.charsScanned };
}

/** Two calls: one model reads the market, a second turns that read into the strict JSON trade. Both receipts are kept. */
export function hybridDecision(o: HybridDecisionOptions): Decide {
  const readModel = o.readModel ?? HYBRID_READ_MODEL;
  const decideModel = o.decideModel ?? HYBRID_DECIDE_MODEL;
  const base = (o.baseUrl ?? OFFROUTER_BASE_URL).replace(/\/+$/, "");
  const doFetch = o.fetch ?? fetch;
  return async (markets) => {
    const offered = promptMarkets(markets, o.symbolOf);
    if (offered.length === 0) throw new DecisionRefused("no market has a fresh mark to decide on");
    const read = await chat(doFetch, base, o.apiKey, readModel, buildReadMessages(offered), 2000);
    const summary = read.content.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!summary) throw new DecisionRefused(`${readModel} returned no market read`);
    o.onRead?.({ model: readModel, summary, receiptIds: read.receiptIds });
    const guard = guardRead(summary);
    o.onGuard?.(guard);
    if (guard.decision !== "allow") throw new DecisionRefused(`the market read failed the read guard (${guard.decision}: ${guard.findings.map((f) => f.code).join(", ") || "unreadable"}); no trade`);
    const messages = buildMessages(offered, o.limits, o.collateral, o.collateralDecimals);
    messages.push({ role: "user", content: `Market read from ${readModel}:\n${summary}\n\nBase the reason on price action, momentum or funding.` });
    const decided = await chat(doFetch, base, o.apiKey, decideModel, messages, 4000);
    const decision = readModelDecision(extractJson(decided.content));
    o.onCall?.({ model: decideModel, receiptIds: decided.receiptIds, receiptUrl: decided.receiptUrl, raw: decided.content, decision });
    return toTradeDecision(decision, markets, o.symbolOf, o.limits);
  };
}

/** A Decide backed by one OffRouter chat completion. A refusal or an unusable answer stops the run; nothing is guessed. */
export function offrouterDecision(o: OffRouterDecisionOptions): Decide {
  const model = o.model ?? OFFROUTER_DEFAULT_MODEL;
  const base = (o.baseUrl ?? OFFROUTER_BASE_URL).replace(/\/+$/, "");
  const doFetch = o.fetch ?? fetch;
  return async (markets) => {
    const offered = promptMarkets(markets, o.symbolOf);
    if (offered.length === 0) throw new DecisionRefused("no market has a fresh mark to decide on");
    const answer = await chat(doFetch, base, o.apiKey, model, buildMessages(offered, o.limits, o.collateral, o.collateralDecimals), 4000);
    const raw = answer.content;
    const decision = readModelDecision(extractJson(raw));
    o.onCall?.({ model, receiptIds: answer.receiptIds, receiptUrl: answer.receiptUrl, raw, decision });
    return toTradeDecision(decision, markets, o.symbolOf, o.limits);
  };
}
