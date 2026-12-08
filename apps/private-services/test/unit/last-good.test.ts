import { describe, expect, test } from "bun:test";
import { lastGood } from "../../src/lib/last-good";

function setup(results: readonly (number | Error)[]) {
  const clock = { now: 0 };
  let reads = 0;
  const get = lastGood(async () => {
    const r = results[Math.min(reads++, results.length - 1)]!;
    if (r instanceof Error) throw r;
    return r;
  }, { ttlMs: 2_000, staleMs: 30_000, now: () => clock.now });
  return { clock, get, reads: () => reads };
}

const down = new Error("rpc down");

describe("last good value", () => {
  test("concurrent callers share one read, and a young value isn't read again", async () => {
    const { clock, get, reads } = setup([1, 2]);
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
    clock.now = 1_999;
    expect(await get()).toBe(1);
    expect(reads()).toBe(1);
    clock.now = 2_000;
    expect(await get()).toBe(2);
  });

  test("a failed read serves the last good value, then the next good read replaces it", async () => {
    const { clock, get } = setup([1, down, 3]);
    await get();
    clock.now = 10_000;
    expect(await get()).toBe(1);
    expect(await get()).toBe(3);
  });

  test("a value older than staleMs is never served", async () => {
    const { clock, get } = setup([1, down]);
    await get();
    clock.now = 30_000;
    await expect(get()).rejects.toThrow("rpc down");
  });

  test("with nothing read yet, the failure reaches the caller", async () => {
    const { get } = setup([down]);
    await expect(get()).rejects.toThrow("rpc down");
  });
});
