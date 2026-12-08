import { afterAll, describe, expect, test } from "bun:test";
import { createPublicClient } from "viem";
import { rpcErrorFields } from "../../src/lib/log";
import { RpcUsage, rpcTransport } from "../../src/lib/transport";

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

describe("RpcUsage", () => {
  test("counts each call by endpoint and method and prices it in Alchemy compute units", async () => {
    // #given a split transport with its own usage counter
    const main = recorder();
    const logs = recorder();
    const usage = new RpcUsage();
    const client = createPublicClient({ transport: rpcTransport({ rpcUrl: main.url, logsRpcUrl: logs.url }, usage) });
    // #when it polls twice and reads once
    await client.getBlockNumber({ cacheTime: 0 });
    await client.getLogs({ fromBlock: 1n, toBlock: 2n });
    await client.getBalance({ address: "0x0000000000000000000000000000000000000001" });
    main.stop();
    logs.stop();
    // #then the report splits calls by endpoint, with eth_blockNumber 10, eth_getLogs 60 and eth_getBalance 20 CU
    expect(usage.take()).toEqual({
      calls: { main: { eth_getBalance: 1 }, logs: { eth_blockNumber: 1, eth_getLogs: 1 } },
      estimatedCu: { main: 20, logs: 70 },
    });
  });

  test("clears on take, so an idle window reports nothing", () => {
    // #given a counter with one call taken
    const usage = new RpcUsage();
    usage.record("main", "eth_call");
    usage.take();
    // #then the next window is empty
    expect(usage.take()).toBeNull();
  });
});

describe("rpcErrorFields", () => {
  test("names the node's refusal, its code and the method from viem's error chain", async () => {
    // #given a node that rejects eth_sendRawTransaction with invalid params
    const server = Bun.serve({ port: 0, fetch: async (req) => {
      const body = (await req.json()) as { id: number };
      return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32602, message: "invalid argument 0: tx too large" } });
    } });
    const client = createPublicClient({ transport: rpcTransport({ rpcUrl: `http://127.0.0.1:${server.port}`, logsRpcUrl: null }, new RpcUsage()) });
    // #when a send fails
    const error = await client.sendRawTransaction({ serializedTransaction: "0x02" }).catch((e: unknown) => e);
    server.stop(true);
    // #then the log fields carry what the first line of the message drops
    expect(rpcErrorFields(error)).toEqual({ details: "invalid argument 0: tx too large", code: -32602, method: "eth_sendRawTransaction" });
  });
});
