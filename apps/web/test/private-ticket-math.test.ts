import { describe, expect, it } from "vitest";
import { maxLeverageTenths, sizeFor } from "@/components/private/trade";
import { below, fillPrice, marginRequirement, pairPnl, positionFee } from "@rooq/private-sdk";
import { fee, margin, slip } from "@/lib/private/math";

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

describe("sizeFor against the coordinator's fill check", () => {
  const spreadBps = 20n;
  const slippageBps = 50n;
  // The BNB BTC market: about 34.5% initial margin, so a 2.9x cap.
  const btc = { imrWad: 345_000_000_000_000_000n, takerFeeBps: 6n, scale: 10n ** 12n };

  for (const isShort of [false, true]) {
    for (const m of [market, btc]) {
      it(`${isShort ? "short" : "long"} at every leverage up to the ${Number(maxLeverageTenths(m.imrWad)) / 10}x cap still fills`, () => {
        const mark = 45_000n * WAD;
        const limit = slip(mark, isShort, slippageBps);
        for (let lev = 10; lev <= maxLeverageTenths(m.imrWad); lev++) {
          const amount = 300_000_000n;
          const size = sizeFor(amount, lev, mark, limit, m);
          // The mark may drift while the order waits; any fill the limit still allows must clear the coordinator.
          for (const driftBps of [-20n, 0n, 20n]) {
            const markNow = (mark * (10_000n + driftBps)) / 10_000n;
            const fill = fillPrice(markNow, isShort ? 1n : 0n, spreadBps);
            if (isShort ? fill < limit : fill > limit) continue;
            const takerFee = positionFee(size, fill, m.takerFeeBps, m.scale);
            const p = pairPnl(isShort ? 1n : 0n, size, fill, markNow, m.scale);
            expect(below(amount - takerFee, p.takerGains, p, marginRequirement(size, markNow, m.imrWad, m.scale))).toBe(false);
          }
        }
      });
    }
  }
});
