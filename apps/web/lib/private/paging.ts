export type PageReader<T> = (from: number) => Promise<{ items: T[]; nextFrom: number | null }>;

/**
 * Hands each page to `apply` as it arrives. A first sync pages the whole pool history, and on a slow phone one page
 * can time out: everything applied before it stays applied, so the next sync resumes there instead of from zero.
 */
export async function pageEach<T>(read: PageReader<T>, from: number, apply: (items: T[]) => void): Promise<void> {
  let cursor = from;
  for (;;) {
    const page = await read(cursor);
    if (page.items.length > 0) apply(page.items);
    if (page.nextFrom === null) return;
    cursor = page.nextFrom;
  }
}
