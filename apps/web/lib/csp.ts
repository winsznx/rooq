import { PUBLIC_CHAIN } from "./network";
import { PV_URL } from "./pv-url";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8700/api/v1";
const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8545";
const MAKER = process.env.NEXT_PUBLIC_MAKER_URL ?? "http://127.0.0.1:8701";
const READ = process.env.NEXT_PUBLIC_PRIVATE_READ_URL ?? "http://127.0.0.1:8710";
const RELAYER = process.env.NEXT_PUBLIC_PRIVATE_RELAYER_URL ?? "http://127.0.0.1:8711";
const PRIVATE_RPC = process.env.NEXT_PUBLIC_PRIVATE_RPC_URL ?? "http://127.0.0.1:8548";
const COMPETITION = process.env.NEXT_PUBLIC_COMPETITION_API_URL ?? "";

function origin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/** The build's own public chain only: a crypto network build never allows Robinhood Chain's RPC, nor the reverse. */
const PUBLIC_CHAIN_ORIGINS: readonly string[] = [PUBLIC_CHAIN.rpcUrls[0] ?? "", PUBLIC_CHAIN.explorerUrl ?? ""];

export function connectSources(isDev: boolean): string[] {
  return ["'self'", origin(API), origin(RPC), origin(MAKER), origin(READ), origin(RELAYER), origin(PRIVATE_RPC), COMPETITION ? origin(COMPETITION) : "", PV_URL ? origin(PV_URL) : "", "data:", ...PUBLIC_CHAIN_ORIGINS, isDev ? "ws://localhost:*" : ""].filter(Boolean);
}

/** No third-party script origin may run near key handling, and only scripts this response nonces may start. */
export function appCsp(nonce: string, inlineHash: string, isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' '${inlineHash}' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connectSources(isDev).join(" ")}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
