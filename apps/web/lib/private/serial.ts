/**
 * Runs `task` one call at a time, in the order asked. Every caller gets its own run, started after the one before it
 * finished, so it sees everything up to that point, and a failed run doesn't stop the next.
 */
export function oneAtATime(task: () => Promise<void>): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  return () => {
    const run = last.then(task);
    last = run.then(() => undefined, () => undefined);
    return run;
  };
}
