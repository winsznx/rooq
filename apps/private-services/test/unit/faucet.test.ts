import { describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";
import { faucetRoutes, parseFaucetConfig, type FaucetChain, type FaucetConfig } from "../../src/lib/faucet";
import { FaucetStore } from "../../src/lib/faucet-store";
import { toServiceError } from "../../src/lib/errors";
import { createLogger } from "../../src/lib/log";

const KEY = `0x${"11".repeat(32)}` as Hex;
const USDG = "0x7E955252E15c84f5768B83c41a71F9eba181802F" as Address;
const FAUCET = "0x00000000000000000000000000000000000000fa" as Address;
const ALICE = "0x00000000000000000000000000000000000000a1";
const BOB = "0x00000000000000000000000000000000000000b2";
const CONTRACT = "0x00000000000000000000000000000000000000c3";
const T0 = 1_800_000_000;

const config = (): FaucetConfig => parseFaucetConfig({ FAUCET_PRIVATE_KEY: KEY }, USDG)!;

interface Sent {
  readonly kind: "eth" | "token";
  readonly to: Address;
  readonly value: bigint;
}

interface Balances {
  stock?: bigint;
  faucetEth?: bigint;
  recipientEth?: bigint;
}

function fakeChain(o: Balances = {}): FaucetChain & { sent: Sent[] } {
  const sent: Sent[] = [];
  let n = 0;
  return {
    sent,
    faucet: FAUCET,
    hasCode: async (a) => a.toLowerCase() === CONTRACT,
    ethBalance: async (a) => (a === FAUCET ? (o.faucetEth ?? 10n ** 18n) : (o.recipientEth ?? 0n)),
    tokenBalance: async () => o.stock ?? 10_000_000_000n,
    sendEth: async (to, value) => {
      sent.push({ kind: "eth", to, value });
      return `0x${(++n).toString(16).padStart(64, "0")}` as Hex;
    },
    sendToken: async (to, value) => {
      sent.push({ kind: "token", to, value });
      return `0x${(++n).toString(16).padStart(64, "0")}` as Hex;
    },
  };
}

function setup(chain = fakeChain(), clock = { t: T0 }) {
  const store = new FaucetStore(":memory:");
  const [route] = faucetRoutes({ config: config(), store, chain, log: createLogger("faucet-test"), now: () => clock.t });
  const claim = async (address: unknown, client = "203.0.113.7") => {
    const req = new Request("http://x/v1/faucet", { method: "POST", body: JSON.stringify({ address }) });
    try {
      const res = await route!.handler({ req, url: new URL(req.url), params: {}, client });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    } catch (error) {
      const e = toServiceError(error);
      return { status: e.statusCode, body: { reasonCode: e.reasonCode, ...(e.details as Record<string, unknown>) } };
    }
  };
  return { chain, clock, claim, store };
}

describe("parseFaucetConfig", () => {
  test("disabled without a key", () => {
    expect(parseFaucetConfig({}, USDG)).toBeNull();
  });

  test("defaults to 500 USDG and 0.003 ETH below 0.001 ETH", () => {
    const c = config();
    expect(c.amount).toBe(500_000_000n);
    expect(c.gasWei).toBe(3_000_000_000_000_000n);
    expect(c.gasBelowWei).toBe(1_000_000_000_000_000n);
    expect(c.cooldownSeconds).toBe(86_400);
    expect(c.token).toBe(USDG);
  });

  test("rejects a malformed key and fractional amounts", () => {
    expect(() => parseFaucetConfig({ FAUCET_PRIVATE_KEY: "0x1234" }, USDG)).toThrow();
    expect(() => parseFaucetConfig({ FAUCET_PRIVATE_KEY: KEY, FAUCET_USDG_AMOUNT: "1.5" }, USDG)).toThrow();
  });
});

describe("POST /v1/faucet", () => {
  test("sends USDG and gas to an empty wallet", async () => {
    const { claim, chain } = setup();
    const r = await claim(ALICE);
    expect(r.status).toBe(200);
    expect(r.body.amount).toBe("500000000");
    expect(r.body.nextClaimAt).toBe(T0 + 86_400);
    expect(chain.sent.map((s) => s.kind)).toEqual(["eth", "token"]);
  });

  test("skips gas when the wallet already has some", async () => {
    const { claim, chain } = setup(fakeChain({ recipientEth: 5n * 10n ** 15n }));
    const r = await claim(ALICE);
    expect(r.status).toBe(200);
    expect(r.body.gasTx).toBeNull();
    expect(chain.sent.map((s) => s.kind)).toEqual(["token"]);
  });

  test("refuses bad and contract addresses", async () => {
    const { claim, chain } = setup();
    expect((await claim("not-an-address")).body.reason).toBe("BAD_ADDRESS");
    expect((await claim(42)).body.reason).toBe("BAD_ADDRESS");
    expect((await claim(CONTRACT)).body.reason).toBe("BAD_ADDRESS");
    expect(chain.sent).toHaveLength(0);
  });

  test("one claim per address per day, whatever the network", async () => {
    const { claim, clock } = setup();
    expect((await claim(ALICE)).status).toBe(200);
    clock.t += 3600;
    const again = await claim(ALICE, "198.51.100.9");
    expect(again.status).toBe(429);
    expect(again.body.reason).toBe("COOLDOWN");
    expect(again.body.retryAfter).toBe(86_400 - 3600);
    clock.t = T0 + 86_400;
    expect((await claim(ALICE, "198.51.100.9")).status).toBe(200);
  });

  test("one claim per network per day, whatever the address", async () => {
    const { claim } = setup();
    expect((await claim(ALICE)).status).toBe(200);
    expect((await claim(BOB)).body.reason).toBe("COOLDOWN");
    expect((await claim(BOB, "198.51.100.9")).status).toBe(200);
  });

  test("refuses when the faucet can't cover a claim", async () => {
    expect((await setup(fakeChain({ stock: 1n })).claim(ALICE)).body.reason).toBe("FAUCET_EMPTY");
    expect((await setup(fakeChain({ faucetEth: 1n })).claim(ALICE)).body.reason).toBe("FAUCET_EMPTY");
  });

  test("a refused claim doesn't start the cooldown", async () => {
    const balances: Balances = { stock: 1n };
    const { claim } = setup(fakeChain(balances));
    expect((await claim(ALICE)).body.reason).toBe("FAUCET_EMPTY");
    balances.stock = 10_000_000_000n;
    expect((await claim(ALICE)).status).toBe(200);
  });

  test("concurrent claims run one at a time and only one wins", async () => {
    const { claim, chain } = setup();
    const results = await Promise.all([claim(ALICE), claim(ALICE), claim(ALICE)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(chain.sent.filter((s) => s.kind === "token")).toHaveLength(1);
  });

  test("stores no raw client address", async () => {
    const { claim, store } = setup();
    await claim(ALICE, "203.0.113.7");
    expect(store.lastClaimAt("0x0000000000000000000000000000000000000000", "203.0.113.7")).toBeNull();
  });
});
