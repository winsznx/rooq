/** The engine stopped waiting for a proof. Nothing was sent. */
export class ProofStalled extends Error {
  constructor() {
    super("The proof didn't finish on this device.");
    this.name = "ProofStalled";
  }
}

interface Watched {
  readonly deadline: number;
  readonly stall: () => void;
}

/**
 * Bounds how long the engine waits for one proof. The limit is wall-clock time, so time the page spent hidden counts:
 * a phone can suspend or kill a hidden page's workers and leave a proof that never settles, and once the page is back
 * the prices that proof was built on are old anyway.
 */
export class ProofWatchdog {
  private readonly watching = new Set<Watched>();

  constructor(private readonly limitMs: number, private readonly onStall: () => void) {}

  /** Settles as `work` does, or rejects with ProofStalled once the limit passes. A result that arrives later is dropped. */
  watch<T>(work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const finish = (): boolean => {
        if (!this.watching.has(entry)) return false;
        this.watching.delete(entry);
        clearTimeout(timer);
        return true;
      };
      const entry: Watched = {
        deadline: Date.now() + this.limitMs,
        stall: () => {
          if (!finish()) return;
          this.onStall();
          reject(new ProofStalled());
        },
      };
      const timer = setTimeout(entry.stall, this.limitMs);
      this.watching.add(entry);
      work.then(
        (value) => {
          if (finish()) resolve(value);
        },
        (error: unknown) => {
          if (finish()) reject(error);
        },
      );
    });
  }

  /** The page is visible again. A proof whose time ran out while it was hidden stops now, not when a held timer fires. */
  check(now: number = Date.now()): void {
    for (const watched of [...this.watching]) if (now >= watched.deadline) watched.stall();
  }
}
