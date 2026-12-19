import { describe, expect, it } from "vitest";
import { refusalText, waitText } from "@/lib/faucet";

describe("waitText", () => {
  it("rounds a long wait to hours", () => {
    expect(waitText(22 * 3600 + 1200)).toBe("22 hours");
  });

  it("says 1 hour between one and two hours", () => {
    expect(waitText(5400)).toBe("1 hour");
  });

  it("counts minutes under an hour, never zero", () => {
    expect([waitText(1), waitText(61), waitText(2700)]).toEqual(["1 minute", "2 minutes", "45 minutes"]);
  });
});

describe("refusalText", () => {
  it("names the wait for a cooldown", () => {
    expect(refusalText(429, { details: { reason: "COOLDOWN", retryAfter: 7200 } })).toBe("This wallet or network already claimed today. You can claim again in 2 hours.");
  });

  it("passes the server's sentence through for other refusals", () => {
    expect(refusalText(503, { message: "The faucet is out of funds right now. It's refilled daily.", details: { reason: "FAUCET_EMPTY" } })).toBe("The faucet is out of funds right now. It's refilled daily.");
  });

  it("falls back to the status when the body is empty", () => {
    expect(refusalText(502, {})).toBe("The faucet answered 502. Try again in a minute.");
  });
});
