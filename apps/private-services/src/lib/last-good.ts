export interface LastGoodOptions {
  /** A value this young is served without reading again. */
  readonly ttlMs: number;
  /** When a read fails, the last good value is served until it is this old. */
  readonly staleMs: number;
  readonly now?: () => number;
}

/** Shares one read between concurrent callers and rides out a short upstream failure on the last good value. */
export function lastGood<T>(read: () => Promise<T>, { ttlMs, staleMs, now = Date.now }: LastGoodOptions): () => Promise<T> {
  let last: { at: number; value: T } | null = null;
  let pending: Promise<T> | null = null;
  return async () => {
    if (last && now() - last.at < ttlMs) return last.value;
    pending ??= read()
      .then((value) => {
        last = { at: now(), value };
        return value;
      })
      .finally(() => {
        pending = null;
      });
    try {
      return await pending;
    } catch (error) {
      if (last && now() - last.at < staleMs) return last.value;
      throw error;
    }
  };
}
