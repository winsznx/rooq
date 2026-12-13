import { describe, expect, it } from "vitest";
import { pageEach, type PageReader } from "../lib/private/paging";

const PAGES: Record<number, { items: number[]; nextFrom: number | null }> = {
  0: { items: [0, 1], nextFrom: 2 },
  2: { items: [2, 3], nextFrom: 4 },
  4: { items: [4], nextFrom: null },
};

describe("paged reads of the pool history", () => {
  it("keeps every page applied before a timeout, so the next sync resumes there", async () => {
    // #given a read API whose third page times out once
    let failNext = true;
    const read: PageReader<number> = async (from) => {
      if (from === 4 && failNext) {
        failNext = false;
        throw new Error("timeout");
      }
      return PAGES[from]!;
    };
    const applied: number[] = [];
    let cursor = 0;
    const apply = (items: number[]) => {
      applied.push(...items);
      cursor = items.at(-1)! + 1;
    };

    // #when the first sync fails on that page
    await expect(pageEach(read, cursor, apply)).rejects.toThrow("timeout");

    // #then the first two pages stay applied and the retry reads only what's left
    expect(applied).toEqual([0, 1, 2, 3]);
    expect(cursor).toBe(4);
    await pageEach(read, cursor, apply);
    expect(applied).toEqual([0, 1, 2, 3, 4]);
  });

  it("skips empty pages without moving the cursor", async () => {
    const seen: number[][] = [];
    await pageEach<number>(async () => ({ items: [], nextFrom: null }), 7, (items) => seen.push(items));
    expect(seen).toEqual([]);
  });
});
