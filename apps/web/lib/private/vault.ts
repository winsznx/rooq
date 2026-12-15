/**
 * Encrypted local storage. Seeds exist on this device only if the person chose "Remember this device", and then only
 * encrypted, under a passkey (WebAuthn PRF) or a non-extractable device key. Operation records are encrypted under a key
 * derived from the account seed, so a different wallet can never read another's records. Nothing here goes to a service.
 */
import { ACCOUNT_DERIVATION } from "./account";
import type { AccountDerivation } from "./deployment-pin";

const DB = "rooq-private-v2";
const STORE = "kv";

interface Blob {
  readonly iv: Uint8Array;
  readonly ct: Uint8Array;
}

export interface Remembered extends Blob {
  readonly method: "passkey" | "device";
  readonly credentialId: string | null;
  readonly accountId: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
  });
}

async function put(key: string, value: unknown): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });
}

async function del(key: string): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
  });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function seal(key: CryptoKey, plain: string): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plain)));
  return { iv, ct };
}

async function unseal(key: CryptoKey, blob: Blob): Promise<string> {
  return decoder.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.iv as BufferSource }, key, blob.ct as BufferSource));
}

/** One AES key from high-entropy input, per purpose. */
async function hkdfKey(secret: Uint8Array, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: encoder.encode(info) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

const seedBytes = (seed: bigint): Uint8Array => {
  const out = new Uint8Array(32);
  let v = seed;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
};

export const operationsKey = (seed: bigint): Promise<CryptoKey> => hkdfKey(seedBytes(seed), "rooq/operations/v1");

// A remembered seed belongs to one account derivation; after a switch the wallet signs again instead of reopening the old account.
const versioned = (base: string, derivation: AccountDerivation, address: string) => `${base}${derivation === 1 ? "" : `:v${derivation}`}:${address.toLowerCase()}`;
const DERIVATIONS: readonly AccountDerivation[] = [1, 2, 3, 4];
const rememberName = (address: string) => versioned("remember", ACCOUNT_DERIVATION, address);
const verifiedName = (address: string) => `verified:${address.toLowerCase()}`;
const deviceKeyName = (address: string) => versioned("device-key", ACCOUNT_DERIVATION, address);

export const loadRemembered = (address: string): Promise<Remembered | undefined> => get<Remembered>(rememberName(address));
export const isVerified = async (address: string): Promise<boolean> => (await get<boolean>(verifiedName(address))) === true;
export const markVerified = (address: string): Promise<void> => put(verifiedName(address), true);
/** Every remembered seed and device key this wallet has here, under any derivation. */
export const rememberedNames = (address: string): string[] => DERIVATIONS.flatMap((d) => [versioned("remember", d, address), versioned("device-key", d, address)]);

/** Forgets this wallet under every derivation, so a seed remembered before a switch doesn't stay on the device. */
export async function forgetRemembered(address: string): Promise<void> {
  for (const name of rememberedNames(address)) await del(name);
}

export async function rememberWithPasskey(address: string, seed: bigint, prf: Uint8Array, credentialId: string, accountId: string): Promise<void> {
  const blob = await seal(await hkdfKey(prf, "rooq/remember/v1"), seed.toString(16));
  await put(rememberName(address), { ...blob, method: "passkey", credentialId, accountId } satisfies Remembered);
}

export async function rememberWithDeviceKey(address: string, seed: bigint, accountId: string): Promise<void> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await put(deviceKeyName(address), key);
  const blob = await seal(key, seed.toString(16));
  await put(rememberName(address), { ...blob, method: "device", credentialId: null, accountId } satisfies Remembered);
}

export async function openRemembered(address: string, prf: Uint8Array | null): Promise<bigint> {
  let record: Remembered | undefined;
  let deviceKey: CryptoKey | undefined;
  try {
    record = await loadRemembered(address);
    if (record?.method === "device") deviceKey = await get<CryptoKey>(deviceKeyName(address));
  } catch (error) {
    console.warn("rooq: remembered sign-in unreadable on this device, cleared", error);
    await forgetRemembered(address).catch((cause: unknown) => console.warn("rooq: couldn't clear the unreadable sign-in", cause));
    throw new Error("This browser lost the saved sign-in for this wallet, so it was cleared. Sign with your wallet instead.");
  }
  if (!record) throw new Error("This device doesn't remember this wallet.");
  const key = record.method === "passkey" ? await hkdfKey(prf!, "rooq/remember/v1") : deviceKey;
  if (!key) throw new Error("This device's key is missing. Sign with your wallet instead.");
  return BigInt(`0x${await unseal(key, record)}`);
}

export async function loadEncrypted<T>(key: CryptoKey, name: string): Promise<T | null> {
  const blob = await get<Blob>(name);
  if (!blob) return null;
  return JSON.parse(await unseal(key, blob)) as T;
}

/**
 * Like loadEncrypted, but a record the browser can no longer read (Chrome's "Data lost due to missing file" when a large
 * value's backing file is gone) is deleted and treated as absent. Everything stored this way rebuilds from the chain, so
 * an unreadable copy must not stop the account from opening.
 */
export async function loadEncryptedOrForget<T>(key: CryptoKey, name: string): Promise<T | null> {
  try {
    return await loadEncrypted<T>(key, name);
  } catch (error) {
    console.warn(`rooq: stored ${name.split(":")[0]} unreadable on this device, cleared`, error);
    await del(name).catch((cause: unknown) => console.warn("rooq: couldn't clear an unreadable stored record", cause));
    return null;
  }
}

export async function saveEncrypted(key: CryptoKey, name: string, value: unknown): Promise<void> {
  await put(name, await seal(key, JSON.stringify(value)));
}
