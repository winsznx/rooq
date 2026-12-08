import { http, type Transport } from "viem";
import type { BaseConfig } from "./config";

/**
 * The methods a service's chain sync repeats every poll. With LOGS_RPC_URL set they go to that endpoint and everything
 * else (calls, gas estimates, sends, receipts) to RPC_URL. Elysium uses this to keep the heavy, range-limited log scans
 * on the free public RPC and the light, latency-sensitive traffic on a keyed provider's free tier.
 */
const SYNC_METHODS: ReadonlySet<string> = new Set(["eth_getLogs", "eth_blockNumber", "eth_getBlockByNumber", "eth_getBlockByHash"]);

/**
 * Alchemy's compute units per method, from alchemy.com/docs/reference/compute-unit-costs (read 2026-12-02). A batch is
 * billed per inner call, so batching saves nothing; folding reads into one Multicall3 eth_call does. 429s are free.
 */
const ALCHEMY_CU: Readonly<Record<string, number>> = {
  eth_blockNumber: 10, eth_call: 26, eth_getLogs: 60, eth_getBlockByNumber: 20, eth_getBlockByHash: 20, eth_getTransactionReceipt: 20,
  eth_getTransactionCount: 20, eth_estimateGas: 20, eth_gasPrice: 20, eth_maxPriorityFeePerGas: 10, eth_feeHistory: 10,
  eth_sendRawTransaction: 40, eth_chainId: 0, eth_getBalance: 20, eth_getCode: 20,
};
/** A method missing from the table is counted at the eth_call price rather than as free. */
const UNLISTED_CU = 26;

export type RpcEndpoint = "main" | "logs";

export interface RpcUsageReport {
  readonly calls: Record<RpcEndpoint, Record<string, number>>;
  readonly estimatedCu: Record<RpcEndpoint, number>;
}

/** Calls a process sent, per endpoint and method, since the last take(): what each service spends on its RPC provider. */
export class RpcUsage {
  private counts: Record<RpcEndpoint, Map<string, number>> = { main: new Map(), logs: new Map() };

  record(endpoint: RpcEndpoint, method: string): void {
    const m = this.counts[endpoint];
    m.set(method, (m.get(method) ?? 0) + 1);
  }

  /** Returns the counts and clears them, or null when nothing was sent. */
  take(): RpcUsageReport | null {
    const { main, logs } = this.counts;
    if (main.size === 0 && logs.size === 0) return null;
    this.counts = { main: new Map(), logs: new Map() };
    const cu = (m: Map<string, number>): number => [...m].reduce((sum, [method, n]) => sum + n * (ALCHEMY_CU[method] ?? UNLISTED_CU), 0);
    return { calls: { main: Object.fromEntries(main), logs: Object.fromEntries(logs) }, estimatedCu: { main: cu(main), logs: cu(logs) } };
  }
}

/** One per process: each service is its own process, so this is that service's usage. */
export const rpcUsage = new RpcUsage();

function counted(transport: Transport, endpoint: RpcEndpoint, usage: RpcUsage): Transport {
  return (params) => {
    const t = transport(params);
    return {
      ...t,
      request: (args, options) => {
        usage.record(endpoint, args.method);
        return t.request(args, options);
      },
    };
  };
}

export function rpcTransport(config: Pick<BaseConfig, "rpcUrl" | "logsRpcUrl">, usage: RpcUsage = rpcUsage): Transport {
  const main = counted(http(config.rpcUrl, { timeout: 15_000, retryCount: 1 }), "main", usage);
  if (!config.logsRpcUrl) return main;
  const logs = counted(http(config.logsRpcUrl, { timeout: 15_000, retryCount: 2 }), "logs", usage);
  return (params) => {
    const m = main(params);
    const l = logs(params);
    return { ...m, request: (args, options) => (SYNC_METHODS.has(args.method) ? l : m).request(args, options) };
  };
}
