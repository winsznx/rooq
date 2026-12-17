import { describe, expect, it } from "vitest";
import { maxLeverageTenths, sizeFor } from "@/components/private/trade";
import { fee, margin } from "@/lib/private/math";

const WAD = 10n ** 18n;
// A market with 50% initial margin (2x), 0.06% taker fee and 6-decimal collateral, like the testnet stock markets.
const market = { imrWad: WAD / 2n, takerFeeBps: 6n, scale: 10n ** 12n };

describe("maxLeverageTenths", () => {
  it("is 1 / initial margin, in tenths", () => {
    expect(maxLeverageTenths(market.imrWad)).toBe(20);
    expect(maxLeverageTenths(WAD / 3n)).toBe(30);
  });

  it("never goes below 1x", () => {
    expect(maxLeverageTenths(WAD * 2n)).toBe(10);
  });
});

describe("sizeFor", () => {
  const mark = 100n * WAD;
  const limit = (mark * 10_050n) / 10_000n;

  it("buys margin times leverage worth of the market", () => {
    const size = sizeFor(100_000_000n, 15, mark, limit, market);
    expect(size).toBe((15n * WAD) / 10n);
  });

  it("always leaves enough margin for initial margin plus the fee", () => {
    for (const lev of [10, 15, 19, 20]) {
      const m = 250_000_000n;
      const size = sizeFor(m, lev, mark, limit, market);
      expect(margin(size, mark, market.imrWad, market.scale) + fee(size, limit, market.takerFeeBps, market.scale)).toBeLessThanOrEqual(m);
    }
  });

  it("returns nothing for no margin or no price", () => {
    expect(sizeFor(0n, 20, mark, limit, market)).toBe(0n);
    expect(sizeFor(100n, 20, 0n, limit, market)).toBe(0n);
  });
});
