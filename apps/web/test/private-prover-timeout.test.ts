import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prover } from "@rooq/private-sdk";
import { abandonProofs, ProofFailed, prove } from "../lib/private/prover";

vi.mock("@rooq/private-sdk", () => ({ Prover: { create: vi.fn() } }));

const PROOF_TIMEOUT_MS = 300_000;
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const PROOF = { proof: new Uint8Array([1]), publicInputs: [] };

describe("prover limit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("self", { crossOriginIsolated: false });
    vi.stubGlobal("fetch", () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
    vi.mocked(Prover.create).mockReset();
    abandonProofs();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("covers loading the prover, not only proving", async () => {
    // #given a prover whose setup never finishes, as when its download stalls
    vi.mocked(Prover.create).mockReturnValue(never());
    const outcome = expect(prove("lock", {})).rejects.toMatchObject({ reason: "PROOF_TIMEOUT" });
    // #when the limit passes
    await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS);
    // #then the proof fails with a reason instead of hanging
    await outcome;
  });

  it("lets the next proof run after one timed out while loading", async () => {
    // #given a first proof whose prover setup hung
    vi.mocked(Prover.create).mockReturnValueOnce(never());
    const first = prove("lock", {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS);
    await first;
    // #when the person retries and the setup works
    vi.mocked(Prover.create).mockResolvedValueOnce({ prove: () => Promise.resolve(PROOF), destroy: () => Promise.resolve() } as unknown as Prover);
    // #then the retry proves
    await expect(prove("lock", {})).resolves.toBe(PROOF);
  });

  it("starts a fresh prover after one hung mid-proof", async () => {
    // #given a cached prover that hangs on its next proof
    const hung = { prove: vi.fn().mockResolvedValueOnce(PROOF).mockReturnValue(never()), destroy: () => never<void>() };
    vi.mocked(Prover.create).mockResolvedValueOnce(hung as unknown as Prover);
    await prove("lock", {});
    const timedOut = prove("lock", {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS);
    expect(await timedOut).toBeInstanceOf(ProofFailed);
    // #when the next proof runs
    vi.mocked(Prover.create).mockResolvedValueOnce({ prove: () => Promise.resolve(PROOF), destroy: () => Promise.resolve() } as unknown as Prover);
    await prove("lock", {});
    // #then it didn't reuse the hung prover
    expect(vi.mocked(Prover.create)).toHaveBeenCalledTimes(2);
  });

  it("doesn't make later proofs wait behind one the engine abandoned", async () => {
    // #given a proof that hangs and is never timed out by its own timer
    vi.mocked(Prover.create).mockResolvedValueOnce({ prove: () => never(), destroy: () => never<void>() } as unknown as Prover);
    void prove("lock", {}).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    // #when the engine abandons it and the person resumes
    abandonProofs();
    vi.mocked(Prover.create).mockResolvedValueOnce({ prove: () => Promise.resolve(PROOF), destroy: () => Promise.resolve() } as unknown as Prover);
    // #then the new proof runs right away on a fresh prover
    await expect(prove("lock", {})).resolves.toBe(PROOF);
  });
});
