import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A minimal in-memory IndexedDB: enough of the request/transaction surface vault.ts uses. Keys listed in `lost` behave
 * like Chrome after a large value's backing file was deleted: reading them fails with NotReadableError.
 */
function fakeIndexedDb(lost: Set<string>) {
  const data = new Map<string, unknown>();
  const later = (fn: () => void) => queueMicrotask(fn);
  const store = {
    get(key: string) {
      const req: { result?: unknown; error?: DOMException; onsuccess?: () => void; onerror?: () => void } = {};
      later(() => {
        if (lost.has(key)) {
          req.error = new DOMException("Data lost due to missing file. Affected record should be considered irrecoverable", "NotReadableError");
          req.onerror?.();
        } else {
          req.result = data.get(key);
          req.onsuccess?.();
        }
      });
      return req;
    },
    put(value: unknown, key: string) {
      data.set(key, value);
      lost.delete(key);
    },
    delete(key: string) {
      data.delete(key);
      lost.delete(key);
    },
  };
  const db = {
    transaction() {
      const tx: { oncomplete?: () => void; onerror?: () => void; objectStore: () => typeof store } = { objectStore: () => store };
      later(() => tx.oncomplete?.());
      return tx;
    },
  };
  return {
    data,
    api: {
      open() {
        const req: { result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {};
        later(() => {
          req.result = db;
          req.onsuccess?.();
        });
        return req;
      },
    },
  };
}

describe("records the browser can no longer read", () => {
  const lost = new Set<string>();
  let fake: ReturnType<typeof fakeIndexedDb>;

  beforeEach(() => {
    lost.clear();
    fake = fakeIndexedDb(lost);
    vi.stubGlobal("indexedDB", fake.api);
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("treats an unreadable stored record as absent and clears it", async () => {
    const vault = await import("@/lib/private/vault");
    const key = await vault.operationsKey(42n);
    await vault.saveEncrypted(key, "ops:acct", [{ id: 1 }]);
    expect(await vault.loadEncryptedOrForget(key, "ops:acct")).toEqual([{ id: 1 }]);

    lost.add("ops:acct");
    await expect(vault.loadEncrypted(key, "ops:acct")).rejects.toThrow("missing file");
    expect(await vault.loadEncryptedOrForget(key, "ops:acct")).toBeNull();
    expect(fake.data.has("ops:acct")).toBe(false);
    expect(await vault.loadEncryptedOrForget(key, "ops:acct")).toBeNull();
  });

  it("clears an unreadable remembered sign-in and asks for a wallet signature", async () => {
    const vault = await import("@/lib/private/vault");
    const address = "0x00000000000000000000000000000000000000aa";
    await vault.rememberWithDeviceKey(address, 123n, "acct");
    expect(await vault.openRemembered(address, null)).toBe(123n);

    const remembered = [...fake.data.keys()].find((k) => k.startsWith("remember"));
    if (!remembered) throw new Error("the remembered sign-in wasn't stored");
    lost.add(remembered);
    await expect(vault.openRemembered(address, null)).rejects.toThrow("Sign with your wallet instead");
    expect([...fake.data.keys()].some((k) => k.startsWith("remember") || k.startsWith("device-key"))).toBe(false);
  });
});
