import { afterAll, describe, expect, test } from "bun:test";
import { createPublicClient } from "viem";
import { rpcTransport } from "../../src/lib/transport";

function recorder(): { url: string; methods: string[]; stop: () => void } {
  const methods: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { id: number; method: string };
      methods.push(body.method);
      const result = body.method === "eth_getLogs" ? [] : "0x1";
      return Response.json({ jsonrpc: "2.0", id: body.id, result });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, methods, stop: () => server.stop(true) };
}

describe("rpcTransport", () => {
  const main = recorder();
  const logs = recorder();
  afterAll(() => {
    main.stop();
    logs.stop();
  });

  test("sends log scans and block polling to LOGS_RPC_URL and everything else to RPC_URL", async () => {
    // #given a client with both endpoints
    const client = createPublicClient({ transport: rpcTransport({ rpcUrl: main.url, logsRpcUrl: logs.url }) });
    // #when it polls, scans and reads
    await client.getBlockNumber({ cacheTime: 0 });
    await client.getLogs({ fromBlock: 1n, toBlock: 2n });
    await client.getBalance({ address: "0x0000000000000000000000000000000000000001" });
    // #then only the read reaches the main endpoint
    expect([logs.methods, main.methods]).toEqual([["eth_blockNumber", "eth_getLogs"], ["eth_getBalance"]]);
  });

  test("uses one endpoint for everything when LOGS_RPC_URL is unset", async () => {
    const only = recorder();
    const client = createPublicClient({ transport: rpcTransport({ rpcUrl: only.url, logsRpcUrl: null }) });
    await client.getBlockNumber({ cacheTime: 0 });
    await client.getBalance({ address: "0x0000000000000000000000000000000000000001" });
    only.stop();
    expect(only.methods).toEqual(["eth_blockNumber", "eth_getBalance"]);
  });
});
