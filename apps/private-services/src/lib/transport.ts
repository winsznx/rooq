import { http, type Transport } from "viem";
import type { BaseConfig } from "./config";

/**
 * The methods a service's chain sync repeats every poll. With LOGS_RPC_URL set they go to that endpoint and everything
 * else (calls, gas estimates, sends, receipts) to RPC_URL. Elysium uses this to keep the heavy, range-limited log scans
 * on the free public RPC and the light, latency-sensitive traffic on a keyed provider's free tier.
 */
const SYNC_METHODS: ReadonlySet<string> = new Set(["eth_getLogs", "eth_blockNumber", "eth_getBlockByNumber", "eth_getBlockByHash"]);

export function rpcTransport(config: Pick<BaseConfig, "rpcUrl" | "logsRpcUrl">): Transport {
  const main = http(config.rpcUrl, { timeout: 15_000, retryCount: 1 });
  if (!config.logsRpcUrl) return main;
  const logs = http(config.logsRpcUrl, { timeout: 15_000, retryCount: 2 });
  return (params) => {
    const m = main(params);
    const l = logs(params);
    return { ...m, request: (args, options) => (SYNC_METHODS.has(args.method) ? l : m).request(args, options) };
  };
}
