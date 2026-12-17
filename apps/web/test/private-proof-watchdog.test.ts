import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProofStalled, ProofWatchdog } from "../lib/private/proof-watchdog";

const LIMIT = 60_000;
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe("proof watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes a proof through when it finishes in time", async () => {
    // #given a watched proof
    const onStall = vi.fn();
    const watched = new ProofWatchdog(LIMIT, onStall).watch(Promise.resolve("proof"));
    // #when it settles before the limit
    // #then its result comes through and nothing is abandoned
    await expect(watched).resolves.toBe("proof");
    expect(onStall).not.toHaveBeenCalled();
  });

  it("passes a proof's own failure through unchanged", async () => {
    // #given a proof that fails before the limit
    const failure = new Error("Cannot satisfy constraint");
    const watched = new ProofWatchdog(LIMIT, vi.fn()).watch(Promise.reject(failure));
    // #then the engine sees the prover's error, not a stall
    await expect(watched).rejects.toBe(failure);
  });

  it("stops waiting for a proof that never settles", async () => {
    // #given a proof stuck in a worker that went away
    const onStall = vi.fn();
    const watched = new ProofWatchdog(LIMIT, onStall).watch(never());
    const outcome = expect(watched).rejects.toBeInstanceOf(ProofStalled);
    // #when the limit passes
    await vi.advanceTimersByTimeAsync(LIMIT);
    // #then it rejects as stalled and the stuck prover work is abandoned once
    await outcome;
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it("keeps waiting until the limit", async () => {
    // #given a slow proof
    const onStall = vi.fn();
    void new ProofWatchdog(LIMIT, onStall).watch(never()).catch(() => undefined);
    // #when it is still running just before the limit
    await vi.advanceTimersByTimeAsync(LIMIT - 1);
    // #then nothing is abandoned
    expect(onStall).not.toHaveBeenCalled();
  });

  it("drops a result that arrives after the stall", async () => {
    // #given a proof that stalls and then finishes late
    let finish: (value: string) => void = () => undefined;
    const late = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const watched = new ProofWatchdog(LIMIT, vi.fn()).watch(late);
    const outcome = expect(watched).rejects.toBeInstanceOf(ProofStalled);
    await vi.advanceTimersByTimeAsync(LIMIT);
    // #when the late proof resolves
    finish("late proof");
    // #then the caller still sees the stall, never the stale proof
    await outcome;
  });

  it("stops a proof as soon as the page is back after being hidden past the limit", async () => {
    // #given a proof started before the page was hidden, with the phone holding its timers
    const onStall = vi.fn();
    const watchdog = new ProofWatchdog(LIMIT, onStall);
    const watched = watchdog.watch(never());
    const outcome = expect(watched).rejects.toBeInstanceOf(ProofStalled);
    vi.setSystemTime(Date.now() + 16 * 3_600_000);
    // #when the page becomes visible
    watchdog.check();
    // #then it stops without waiting for the held timer
    await outcome;
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it("leaves a proof alone when the page comes back inside the limit", async () => {
    // #given a proof whose page was hidden briefly
    const onStall = vi.fn();
    const watchdog = new ProofWatchdog(LIMIT, onStall);
    void watchdog.watch(never()).catch(() => undefined);
    vi.setSystemTime(Date.now() + LIMIT - 1);
    // #when the page becomes visible
    watchdog.check();
    // #then the proof keeps running
    expect(onStall).not.toHaveBeenCalled();
  });
});
