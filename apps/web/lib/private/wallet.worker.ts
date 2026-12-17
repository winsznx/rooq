import { keccak256 } from "viem";
import { ACCOUNT_DERIVATION, PREVIOUS_DERIVATION } from "./account";
import { ChainState, ServiceDown } from "./chain-state";
import { PRIVATE_CHAIN_ID, PRIVATE_RECORD_VERSION } from "./config";
import type { Engine } from "./engine";
import { DEPLOYMENT_MISMATCH, NOT_DEPLOYED } from "./deployment-pin";
import type { DepositReservation } from "./deposit-reservations";
import { Named } from "./named";
import { buildPublicView } from "./public-view";
import { forgetRemembered, isVerified, loadEncryptedOrForget, loadRemembered, markVerified, openRemembered, operationsKey, rememberWithDeviceKey, rememberWithPasskey, saveEncrypted } from "./vault";
import type { AccountSource, PrivateOp, RememberedInfo, VaultStatus, WorkerEvent, WorkerRequest } from "./types";

const ctx = self as unknown as { postMessage: (m: unknown) => void; onmessage: ((e: MessageEvent) => void) | null };
const emit = (event: WorkerEvent) => ctx.postMessage(event);

interface Session {
  readonly address: string;
  readonly seed: bigint;
  readonly accountId: string;
  readonly source: AccountSource;
}

let chain: ChainState | null = null;
let session: Session | null = null;
let engine: Engine | null = null;
let currentWallet: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let persistQueue: Promise<unknown> = Promise.resolve();
type Runtime = typeof import("./account-runtime");
let runtime: Promise<Runtime> | null = null;

/** The proving engine, loaded once: on account open, or in the background after the first public view is shown. */
const loadRuntime = (): Promise<Runtime> =>
  (runtime ??= import("./account-runtime").then(async (r) => {
    r.installCrsMirror();
    await r.initCrypto();
    return r;
  }));

function emitStatus(status: VaultStatus, remembered: RememberedInfo | null, verified: boolean) {
  emit({ e: "status", status, remembered, source: session?.source ?? null, verified });
}

async function publishStatus() {
  if (session && engine) {
    const r = await loadRemembered(session.address);
    emitStatus("unlocked", r ? { method: r.method, credentialId: r.credentialId } : null, true);
    return;
  }
  if (!currentWallet) {
    emitStatus("no_wallet", null, false);
    return;
  }
  const [remembered, verified] = await Promise.all([loadRemembered(currentWallet), isVerified(currentWallet)]);
  emitStatus(remembered ? "unlock" : "sign", remembered ? { method: remembered.method, credentialId: remembered.credentialId } : null, verified);
}

function schedule() {
  if (!engine) return;
  const delay = engine.hasActive() ? 1_000 : 3_000;
  timer = setTimeout(() => {
    if (!engine) return;
    void engine.syncOnce().finally(() => {
      persistScan(false);
      schedule();
    });
  }, delay);
}

let releaseSession: (() => void) | null = null;

const SCAN_SAVE_EVERY_MS = 20_000;
/** Saves the open account's decrypted results; replaced on every account open. */
let persistScan: (force: boolean) => void = () => undefined;

/** Stored JSON can't hold bigints, so they travel as "n:<digits>", the same as operation records. */
const toStored = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `n:${x.toString()}` : x)));
const fromStored = (v: unknown): unknown => (v === null ? null : JSON.parse(JSON.stringify(v), (_k, x: unknown) => (typeof x === "string" && /^n:-?\d+$/.test(x) ? BigInt(x.slice(2)) : x)));

/** One unlocked tab per account: two engines would race on the same notes and overwrite each other's records. */
function claimSession(accountId: string): Promise<boolean> {
  return new Promise((resolve) => {
    void navigator.locks.request(`rooq-private-session:${accountId}`, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return undefined;
      }
      resolve(true);
      return new Promise<void>((release) => {
        releaseSession = release;
      });
    });
  });
}

async function stopEngine() {
  if (timer) clearTimeout(timer);
  timer = null;
  engine?.stop();
  engine = null;
  session = null;
  persistScan = () => undefined;
  releaseSession?.();
  releaseSession = null;
  if (runtime) await (await runtime).destroyProvers();
}

/** The derivation a signature was made under: the current one, or the pin's previous one when the sheet asked for it. */
function signedDerivation(previous: boolean | undefined) {
  if (!previous) return ACCOUNT_DERIVATION;
  if (PREVIOUS_DERIVATION === null) throw new Named("NO_PREVIOUS_ACCOUNT", "This deployment has no previous sign-in.", false);
  return PREVIOUS_DERIVATION;
}

async function openAccount(address: string, seed: bigint, source: AccountSource) {
  const r = await loadRuntime();
  chain ??= new ChainState();
  await stopEngine();
  const scanner = new r.Scanner(seed, PRIVATE_RECORD_VERSION);
  const accountId = keccak256(r.toHex32(scanner.main.owner));
  if (!(await claimSession(accountId))) throw new Named("OPEN_IN_OTHER_TAB", "This account is already open in another tab. Lock it there or close that tab.", false);
  session = { address, seed, accountId, source };
  const key = await operationsKey(seed);
  const name = `ops:${accountId}`;
  const persist = (ops: readonly unknown[]) => {
    const snapshot = JSON.parse(JSON.stringify(ops, (_k, v: unknown) => (typeof v === "bigint" ? `n:${v.toString()}` : v))) as unknown;
    persistQueue = persistQueue.then(() => saveEncrypted(key, name, snapshot)).catch((error: unknown) => console.warn("rooq: operation records not stored", error));
  };
  const depositsName = `deposits:${accountId}`;
  let depositQueue: Promise<void> = Promise.resolve();
  const persistDeposits = (reservations: readonly DepositReservation[]): Promise<void> => {
    const snapshot = reservations.map((d) => ({ ...d }));
    depositQueue = depositQueue.catch((error: unknown) => console.warn("rooq: an earlier deposit reservation wasn't stored", error)).then(() => saveEncrypted(key, depositsName, snapshot));
    return depositQueue;
  };
  engine = new r.Engine(chain, scanner, r.addressOfKeys(scanner.main), persist, (view, ops: readonly PrivateOp[]) => {
    if (view) emit({ e: "view", view });
    emit({ e: "ops", ops });
  }, persistDeposits);
  engine.restoreDeposits((await loadEncryptedOrForget<DepositReservation[]>(key, depositsName)) ?? []);
  // Decrypted results from earlier visits, sealed with this account's key: each record is tried against the keys once per device.
  const scanName = `scan:${accountId}:${PRIVATE_CHAIN_ID}:${PRIVATE_RECORD_VERSION}`;
  try {
    scanner.importCache(fromStored(await loadEncryptedOrForget<unknown>(key, scanName)));
  } catch (error) {
    console.warn("rooq: stored scan results unreadable, decrypting again", error);
  }
  let scanSaved = scanner.cacheSize();
  let scanSavedAt = 0;
  persistScan = (force: boolean) => {
    const size = scanner.cacheSize();
    if (size === scanSaved || (!force && Date.now() - scanSavedAt < SCAN_SAVE_EVERY_MS)) return;
    scanSaved = size;
    scanSavedAt = Date.now();
    persistQueue = persistQueue.then(() => saveEncrypted(key, scanName, toStored(scanner.exportCache()))).catch((error: unknown) => console.warn("rooq: scan results not stored", error));
  };
  const stored = (await loadEncryptedOrForget<unknown[]>(key, name)) ?? [];
  engine.ops = JSON.parse(JSON.stringify(stored), (_k, v: unknown) => (typeof v === "string" && /^n:-?\d+$/.test(v) ? BigInt(v.slice(2)) : v)) as Engine["ops"];
  engine.restore();
  emit({ e: "ops", ops: engine.publicOps() });
  // The account is open now. Its first read of the chain can take a minute on a slow connection, so it runs behind the
  // open sheet instead of holding it, and anything that needs the account's data waits for it in `synced`.
  await publishStatus();
  const opened = engine;
  const reading = chain;
  const progress = setInterval(() => emit({ e: "progress", loaded: reading.records.length + reading.deposits.length, total: reading.queueLength }), 1_500);
  void opened.syncOnce().finally(() => {
    clearInterval(progress);
    if (engine !== opened) return;
    persistScan(true);
    opened.resume();
    schedule();
  });
}

const FIRST_SYNC_WAIT_MS = 120_000;

/** Resolves once the open account has read the chain at least once, so an action never runs against an empty account. */
async function synced(): Promise<Engine> {
  const deadline = Date.now() + FIRST_SYNC_WAIT_MS;
  for (;;) {
    if (!engine) throw new Named("LOCKED", "Open your account first.", false);
    if (engine.decoded) return engine;
    if (Date.now() > deadline) throw new Named("NOT_SYNCED", "Your account is still loading from chain data. Try again in a moment.");
    await new Promise((r) => setTimeout(r, 500));
  }
}

let runtimePrefetch: ReturnType<typeof setTimeout> | null = null;

async function publicTick() {
  chain ??= new ChainState();
  if (!engine) {
    try {
      await chain.syncPublic();
      emit({ e: "view", view: buildPublicView(chain, null) });
      // Warm the engine once the page has something to show, so opening an account doesn't wait for the download.
      runtimePrefetch ??= setTimeout(() => void loadRuntime().catch((error: unknown) => console.warn("rooq: proving engine not loaded yet", error)), 2_000);
    } catch (error) {
      console.warn("rooq: public data read failed", error);
      const code = error instanceof ServiceDown ? (error.service === "rpc" ? "NETWORK_UNREACHABLE" : error.detail === DEPLOYMENT_MISMATCH || error.detail === NOT_DEPLOYED ? error.detail : `${error.service.toUpperCase()}_UNAVAILABLE`) : "SYNC_FAILED";
      if (chain.deployment) emit({ e: "view", view: buildPublicView(chain, code) });
      else emit({ e: "offline", code });
    }
  }
  setTimeout(() => void publicTick(), 4_000);
}
void publicTick();

function requireCurrentWallet(address: string) {
  if (address.toLowerCase() !== currentWallet) throw new Named("WALLET_CHANGED", "The connected wallet changed. Sign with the wallet you want to use.", false);
}

async function handle(r: WorkerRequest): Promise<unknown> {
  switch (r.m) {
    case "wallet": {
      const next = r.address?.toLowerCase() ?? null;
      if (next !== currentWallet) {
        await stopEngine();
        emit({ e: "ops", ops: [] });
        if (chain?.deployment) emit({ e: "view", view: buildPublicView(chain, null) });
      }
      currentWallet = next;
      await publishStatus();
      return true;
    }
    case "signatures": {
      requireCurrentWallet(r.address);
      if (r.first.toLowerCase() !== r.second.toLowerCase()) throw new Named("NON_DETERMINISTIC", "This wallet signed the same message two different ways, so it can't hold a stable private account. Use a passkey instead.", false);
      await markVerified(r.address);
      await openAccount(r.address, (await loadRuntime()).seedFromSignature(r.first, signedDerivation(r.previous)), r.previous ? "previous" : "signature");
      return true;
    }
    case "signature": {
      requireCurrentWallet(r.address);
      await openAccount(r.address, (await loadRuntime()).seedFromSignature(r.signature, signedDerivation(r.previous)), r.previous ? "previous" : "signature");
      return true;
    }
    case "prfSeed": {
      requireCurrentWallet(r.address);
      await openAccount(r.address, (await loadRuntime()).seedFromPrf(r.output), "passkey");
      return true;
    }
    case "unlockRemembered": {
      requireCurrentWallet(r.address);
      await openAccount(r.address, await openRemembered(r.address, r.output), "remembered");
      return true;
    }
    case "rememberPasskey": {
      if (!session) throw new Named("LOCKED", "Open your account first.", false);
      if (session.source === "previous") throw new Named("PREVIOUS_ACCOUNT", "Only your current account can be remembered here.", false);
      await rememberWithPasskey(session.address, session.seed, r.output, r.credentialId, session.accountId);
      await publishStatus();
      return true;
    }
    case "rememberDevice": {
      if (!session) throw new Named("LOCKED", "Open your account first.", false);
      if (session.source === "previous") throw new Named("PREVIOUS_ACCOUNT", "Only your current account can be remembered here.", false);
      await rememberWithDeviceKey(session.address, session.seed, session.accountId);
      await publishStatus();
      return true;
    }
    case "forgetRemembered": {
      if (session) await forgetRemembered(session.address);
      else if (currentWallet) await forgetRemembered(currentWallet);
      await publishStatus();
      return true;
    }
    case "lock": {
      await stopEngine();
      emit({ e: "ops", ops: [] });
      if (chain?.deployment) emit({ e: "view", view: buildPublicView(chain, null) });
      await publishStatus();
      return true;
    }
    case "prepareShield":
      return (await synced()).prepareShield();
    case "shieldSent":
      await engine!.shieldSent(r.depositIndex, r.hash);
      return true;
    case "shieldFinished":
      await engine!.shieldFinished(r.depositIndex);
      return true;
    case "start":
      return (await synced()).start(r.op);
    case "readMark":
      return chain!.readMark(r.market);
    case "readPoolOracle":
      return (chain ??= new ChainState()).readPoolOracle(r.pool, r.market);
    case "retryOp":
      engine!.retry(r.id);
      return true;
    case "cancelOp":
      engine!.cancel(r.id);
      return true;
    case "dismissOp":
      engine!.dismiss(r.id);
      return true;
    case "directOp":
      engine!.goDirect(r.id);
      return true;
    case "walletTxSent":
      engine!.walletTxSent(r.id, r.hash);
      return true;
    case "walletTxFailed":
      engine!.walletTxFailed(r.id, r.reason, r.message);
      return true;
    case "scanCheck": {
      // Runs on this device only and returns counts and timings, never a note or a key.
      if (!session || !chain) throw new Named("LOCKED", "Open your account first.", false);
      const rt = await loadRuntime();
      const summary = (d: ReturnType<InstanceType<Runtime["Scanner"]>["decode"]>) => JSON.stringify({ n: d.notes.map((x) => `${x.leafIndex}:${x.value}`), l: d.locks.map((x) => x.leafIndex), p: d.positions.map((x) => `${x.id}:${x.versions.map((v) => v.leafIndex).join(",")}`), c: d.claims.map((x) => x.leafIndex), lp: d.lps.map((x) => x.leafIndex), a: d.nextAddress, k: d.nextDeposit });
      const run = (bounded: boolean) => {
        const s = new rt.Scanner(session!.seed, PRIVATE_RECORD_VERSION);
        s.scanFromFirstUse = bounded;
        const t = performance.now();
        const d = s.decode(chain!);
        return { ms: Math.round(performance.now() - t), d, key: summary(d) };
      };
      const full = run(false);
      const fast = run(true);
      return { match: full.key === fast.key, fullMs: full.ms, fastMs: fast.ms, addresses: full.d.nextAddress, notes: full.d.notes.length, positions: full.d.positions.length, claims: full.d.claims.length, locks: full.d.locks.length };
    }
    case "pageShown":
      engine?.pageShown();
      return true;
    case "syncNow":
      if (!engine) return false;
      void engine.syncOnce();
      return true;
    case "tradeReceipt":
      return (await synced()).tradeReceipt(r.positionId, r.disclosure, r.competition);
  }
}

ctx.onmessage = (event: MessageEvent<{ id: number; request: WorkerRequest }>) => {
  const { id, request } = event.data;
  handle(request).then(
    (result) => ctx.postMessage({ id, ok: true, result }),
    (error: unknown) => ctx.postMessage({ id, ok: false, reason: error instanceof Named ? error.reason : "ERROR", message: error instanceof Error ? error.message : String(error) }),
  );
};

