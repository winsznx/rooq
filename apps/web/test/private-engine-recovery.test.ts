import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainState } from "../lib/private/chain-state";
import { Engine, PROOF_STALL_MS } from "../lib/private/engine";
import { abandonProofs, prove } from "../lib/private/prover";
import type { Scanner } from "../lib/private/scanner";

vi.mock("../lib/private/prover", () => ({
  prove: vi.fn(),
  abandonProofs: vi.fn(),
  ProofFailed: class ProofFailed extends Error {},
}));

vi.mock("@rooq/private-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rooq/private-sdk")>()),
  exitRequestWitness: () => ({ inputs: {}, root: 1n, nullifier: 2n }),
}));

type OpRecord = Engine["ops"][number];

const EXIT: OpRecord["intent"] = { t: "exit", position: "p1" };
const SHORT: OpRecord["intent"] = { t: "perpOpen", market: 7n, isShort: true, size: 10n, margin: 5n, limit: 1n, expiry: 3_600n };
const PARTS_SENT: OpRecord["parts"] = [{ action: "lock", body: "{}", jobId: "0xabc", done: false, tx: null }];

function record(over: Partial<OpRecord> = {}): OpRecord {
  return {
    id: "op1", icons: [], kind: "trade", title: "Open short 10.0000 VVV", href: "/app/trade", createdAt: 0, updatedAt: 0, stage: "preparing_proof",
    steps: [{ label: "Prove on this device", stage: "preparing_proof" }], quoteExpiresAt: null, finalityNote: null, message: null, reason: null,
    canRetry: false, canCancel: true, dismissed: false, walletCall: null, offerDirect: false, intent: EXIT, parts: [], data: {}, ...over,
  };
}

function engineWith(ops: OpRecord[], chainOverrides: Record<string, unknown> = {}): Engine {
  const decoded = { legacy: false, notes: [], locks: [], claims: [], lps: [], nextAddress: 0, positions: [{ id: "p1", keys: { sk: 1n }, versions: [{ leafIndex: 0, pair: {}, nullifier: 3n }] }] };
  const chain = { sync: () => Promise.resolve(), deployment: { id: 1n }, tree: {}, processed: 1, chainNow: 0n, relayJob: () => new Promise(() => undefined), ...chainOverrides } as unknown as ChainState;
  const scanner = { decode: () => decoded, main: {} } as unknown as Scanner;
  const engine = new Engine(chain, scanner, "rooq1test", vi.fn(), vi.fn(), () => Promise.resolve());
  engine.decoded = decoded as unknown as Engine["decoded"];
  engine.ops = ops;
  return engine;
}

const op = (engine: Engine, id = "op1"): OpRecord => engine.ops.find((o) => o.id === id)!;

describe("operations left proving", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { locks: { request: (_name: string, run: () => Promise<unknown>) => run() } });
    vi.mocked(prove).mockReset().mockReturnValue(new Promise(() => undefined));
    vi.mocked(abandonProofs).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("on unlock, before the first chain read", () => {
    it("shows a proof that died with the page as needing a Resume, not as proving", () => {
      // #given a record stored while its proof was being built, from a page that has since closed
      const engine = engineWith([record()]);
      // #when the account opens
      engine.restore();
      // #then it reads as interrupted with Resume offered
      expect(op(engine)).toMatchObject({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true });
    });

    it("leaves an operation whose proof was already submitted for the chain read to pick up", () => {
      // #given a record whose proof reached the relayer
      const engine = engineWith([record({ stage: "submitted", parts: PARTS_SENT })]);
      // #when the account opens
      engine.restore();
      // #then it isn't marked interrupted
      expect(op(engine).stage).toBe("submitted");
    });
  });

  describe("a proof that never finishes", () => {
    it("keeps proving until the limit", async () => {
      // #given a proof stuck in the prover
      const engine = engineWith([record({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true })]);
      engine.retry("op1");
      // #when the limit hasn't passed yet
      await vi.advanceTimersByTimeAsync(PROOF_STALL_MS - 1);
      // #then it still shows as proving
      expect(op(engine).stage).toBe("preparing_proof");
    });

    it("is marked interrupted once the limit passes, and the stuck prover work is dropped", async () => {
      // #given a proof stuck in the prover
      const engine = engineWith([record({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true })]);
      engine.retry("op1");
      // #when the limit passes
      await vi.advanceTimersByTimeAsync(PROOF_STALL_MS);
      // #then Resume is offered with the stall's own copy, and later proofs won't queue behind the stuck one
      expect({ ...op(engine), abandoned: vi.mocked(abandonProofs).mock.calls.length }).toMatchObject({
        stage: "recovery_required", reason: "INTERRUPTED", canRetry: true, message: expect.stringContaining("didn't finish on this device") as unknown, abandoned: 1,
      });
    });

    it("is stopped as soon as the page is back after a phone held its timers", async () => {
      // #given a proof that started before the page was hidden for hours
      const engine = engineWith([record({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true })]);
      engine.retry("op1");
      await vi.advanceTimersByTimeAsync(0);
      vi.setSystemTime(Date.now() + 16 * 3_600_000);
      // #when the page becomes visible
      engine.pageShown();
      await vi.advanceTimersByTimeAsync(0);
      // #then it is interrupted right away
      expect(op(engine).stage).toBe("recovery_required");
    });

    it("can be resumed after the watchdog, and proves again", async () => {
      // #given an operation the watchdog stopped
      const engine = engineWith([record({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true })]);
      engine.retry("op1");
      await vi.advanceTimersByTimeAsync(PROOF_STALL_MS);
      // #when the person presses Resume
      engine.retry("op1");
      await vi.advanceTimersByTimeAsync(0);
      // #then a fresh proof starts instead of the click being refused
      expect(vi.mocked(prove)).toHaveBeenCalledTimes(2);
    });

    it("stays cancelled when the person cancelled it before the limit", async () => {
      // #given a stuck proof the person cancelled
      const engine = engineWith([record({ stage: "recovery_required", reason: "INTERRUPTED", canRetry: true })]);
      engine.retry("op1");
      await vi.advanceTimersByTimeAsync(0);
      engine.cancel("op1");
      // #when the limit passes
      await vi.advanceTimersByTimeAsync(PROOF_STALL_MS);
      // #then it isn't brought back as needing attention
      expect(op(engine).stage).toBe("cancelled");
    });

    it("never touches an operation whose proof was already submitted", async () => {
      // #given a submitted proof whose relayer job hasn't answered for a long time
      const engine = engineWith([record({ stage: "submitted", parts: PARTS_SENT })]);
      engine.resume();
      // #when well past the proof limit, with the page coming back too
      await vi.advanceTimersByTimeAsync(PROOF_STALL_MS * 2);
      engine.pageShown();
      // #then it is still submitted
      expect(op(engine).stage).toBe("submitted");
    });
  });

  describe("Resume after an interruption", () => {
    it("gives the new proof a fresh lock expiry instead of the stored one", () => {
      // #given an order interrupted hours ago, with the expiry its first proof chose
      const engine = engineWith([record({ intent: SHORT, stage: "recovery_required", reason: "INTERRUPTED", canRetry: true, data: { expiryAt: 1_000n, payoutIndex: 4 } })], { sync: () => new Promise(() => undefined) });
      // #when the person presses Resume
      engine.retry("op1");
      // #then the expiry is chosen again from current chain time, and the one-time address is kept
      expect(op(engine).data).toEqual({ payoutIndex: 4 });
    });

    it("keeps the stored terms on a retry after any other failure", () => {
      // #given an order that failed for another reason
      const engine = engineWith([record({ intent: SHORT, stage: "failed", reason: "ORACLE_STALE", canRetry: true, data: { expiryAt: 1_000n, payoutIndex: 4 } })], { sync: () => new Promise(() => undefined) });
      // #when the person presses Retry
      engine.retry("op1");
      // #then the terms are unchanged
      expect(op(engine).data).toEqual({ expiryAt: 1_000n, payoutIndex: 4 });
    });
  });
});
