import { privateKeyToAccount } from "viem/accounts";
import { serializeCompactSignature, signatureToCompactSignature, parseSignature, serializeSignature, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { accountMessage } from "../lib/private/account";
import { normalizedSignature, seedFromSignature } from "../lib/private/backup";
import { rememberedNames } from "../lib/private/vault";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
const signer = privateKeyToAccount(KEY);

async function signed(): Promise<Hex> {
  return signer.signMessage({ message: accountMessage(signer.address, 2) });
}

describe("account derivation v4 (a plain sign-in)", () => {
  it("names the site and says only what signing does, with no key or spending language", () => {
    // #given the v4 message on rooq.trade
    const message = accountMessage(signer.address, 4, "rooq.trade");
    // #then it reads as a sign-in that moves nothing
    expect(message.startsWith("rooq.trade wants you to sign in with your Ethereum account:")).toBe(true);
    expect(message).toContain("Sign in to Rooq. This opens your private account on this device. It sends no transaction, moves no funds and approves no tokens.");
    expect(message).not.toMatch(/key|spend/i);
    expect(message).toContain("Nonce: rooqsignin4");
  });

  it("opens a different account from v2, so older accounts are reached through the previous sign-in", async () => {
    const sig = await signer.signMessage({ message: accountMessage(signer.address, 4, "rooq.trade") });
    expect(seedFromSignature(sig, 4)).not.toBe(seedFromSignature(await signed(), 2));
  });

  it("leaves the v2 and v3 messages exactly as they were", () => {
    expect(accountMessage(signer.address, 2)).toContain("This signature is the key to your private balance");
    expect(accountMessage(signer.address, 3, "bnb.rooq.trade")).toContain("Only sign this on bnb.rooq.trade.");
  });
});

describe("account derivation v3 (each site signs for its own host)", () => {
  it("names the site's host, so wallets don't flag a sign-in for another site", () => {
    // #given the v3 message for bnb.rooq.trade
    const message = accountMessage(signer.address, 3, "bnb.rooq.trade");
    // #then the domain, URI and statement all name that host, and nothing else changes from v2
    expect(message.startsWith("bnb.rooq.trade wants you to sign in with your Ethereum account:")).toBe(true);
    expect(message).toContain("URI: https://bnb.rooq.trade");
    expect(message).toContain("Only sign this on bnb.rooq.trade.");
    expect(message).not.toContain("https://rooq.trade");
    expect(message.replaceAll("bnb.rooq.trade", "rooq.trade")).toBe(accountMessage(signer.address, 2));
  });

  it("signs the same bytes as v2 on rooq.trade, so Robinhood Chain accounts don't change", () => {
    expect(accountMessage(signer.address, 3, "rooq.trade")).toBe(accountMessage(signer.address, 2));
  });

  it("derives a different account on another host, which is why the host is pinned per deployment", async () => {
    const bnb = await signer.signMessage({ message: accountMessage(signer.address, 3, "bnb.rooq.trade") });
    expect(seedFromSignature(bnb, 3)).not.toBe(seedFromSignature(await signed(), 2));
  });
});

describe("account derivation v2 (audit findings 26, 27)", () => {
  it("binds the message to the Rooq origin with fixed fields", () => {
    // #given the v2 message for one wallet
    const message = accountMessage(signer.address, 2);
    // #then it is a SIWE message for rooq.trade that never depends on the clock or the page
    expect(message.startsWith("rooq.trade wants you to sign in with your Ethereum account:")).toBe(true);
    expect(message).toContain(`\n${signer.address}\n`);
    expect(message).toContain("URI: https://rooq.trade");
    expect(message).toContain("Nonce: rooqprivateaccountv2");
    expect(message).toContain("Issued At: 2026-11-17T00:00:00.000Z");
    expect(accountMessage(signer.address.toLowerCase() as Hex, 2)).toBe(message);
  });

  it("gives one account whether the wallet returns v as 27/28, 0/1 or the compact form", async () => {
    // #given one signature in the three encodings wallets return
    const sig = await signed();
    const parsed = parseSignature(sig);
    const zeroOne = serializeSignature({ r: parsed.r, s: parsed.s, yParity: parsed.yParity });
    const v27 = serializeSignature({ r: parsed.r, s: parsed.s, v: BigInt(27 + (parsed.yParity ?? 0)) });
    const compact = serializeCompactSignature(signatureToCompactSignature(parsed));
    // #then every encoding derives the same seed
    const seed = seedFromSignature(sig, 2);
    expect(seedFromSignature(zeroOne, 2)).toBe(seed);
    expect(seedFromSignature(v27, 2)).toBe(seed);
    expect(seedFromSignature(compact, 2)).toBe(seed);
  });

  it("folds a high-s signature onto its low-s twin", async () => {
    // #given the malleable twin of a signature (s -> n - s, parity flipped)
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const parsed = parseSignature(await signed());
    const high = serializeSignature({ r: parsed.r, s: `0x${(N - BigInt(parsed.s)).toString(16).padStart(64, "0")}`, yParity: (parsed.yParity ?? 0) ^ 1 });
    // #then both normalize to the same bytes
    expect(normalizedSignature(high)).toEqual(normalizedSignature(serializeSignature(parsed)));
  });

  it("keeps version 1 exactly as before, so current accounts don't move", async () => {
    // #given a raw v1 signature
    const sig = await signer.signMessage({ message: accountMessage(signer.address, 1) });
    // #then v1 still hashes the raw bytes and differs from v2
    expect(accountMessage(signer.address, 1).startsWith("Rooq private account\n")).toBe(true);
    expect(seedFromSignature(sig, 1)).not.toBe(seedFromSignature(sig, 2));
  });

  it("refuses a long smart-wallet signature rather than truncating it into a seed", () => {
    const long = `0x${"ab".repeat(65)}${"00".repeat(100)}` as Hex;
    expect(() => seedFromSignature(long, 2)).toThrow();
  });
});

describe("forgetting a remembered wallet (re-audit)", () => {
  it("names the remembered seed and device key under every derivation", () => {
    const address = "0xF39FD6E51AAD88F6F4CE6AB8827279CFFFB92266";
    const lower = address.toLowerCase();
    expect(rememberedNames(address).sort()).toEqual([
      `device-key:${lower}`, `device-key:v2:${lower}`, `device-key:v3:${lower}`, `device-key:v4:${lower}`,
      `remember:${lower}`, `remember:v2:${lower}`, `remember:v3:${lower}`, `remember:v4:${lower}`,
    ]);
  });
});

describe("account derivation v3 on rooq.trade", () => {
  it("opens the same account as v2, so moving rooq.trade to v3 would change nothing", async () => {
    const sig = await signer.signMessage({ message: accountMessage(signer.address, 3, "rooq.trade") });
    expect(seedFromSignature(sig, 3)).toBe(seedFromSignature(await signed(), 2));
  });
});
