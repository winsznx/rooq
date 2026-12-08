/**
 * Structured one-line JSON logs, as in apps/api and apps/indexer. Callers pass counts, reasons, block numbers and public
 * transaction hashes only. This is a deliberately small backstop that drops any field whose name could carry a secret.
 */
const DEBUG = process.env.LOG_LEVEL === "debug";
const FORBIDDEN_FIELD = /(^|_)(sk|seed|secret|key|mnemonic|witness|plaintext|proof|ciphertext|ip|address|path)($|_)/i;

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  debug(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, error: unknown, fields?: Record<string, unknown>): void;
}

function clean(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([k]) => !FORBIDDEN_FIELD.test(k)));
}

/** Long hex runs in an error message can only be keys, witnesses or calldata, so they never reach a log line. */
export function scrubMessage(message: string): string {
  return message.replace(/0x[0-9a-fA-F]{16,}/g, "<hex>").replace(/\b\d{32,}\b/g, "<num>").slice(0, 300);
}

export function errorMessage(error: unknown): string {
  return scrubMessage(error instanceof Error ? error.message.split("\n")[0] ?? error.name : String(error));
}

/**
 * For a failed RPC call: the node's own words, its JSON-RPC code and the method that failed. viem keeps these on the error
 * and its causes, not on the first line of the message, so a log with only errorMessage() can't say what the node refused.
 */
export function rpcErrorFields(error: unknown): { details: string | null; code: number | null; method: string | null } {
  let details: string | null = null;
  let code: number | null = null;
  let method: string | null = null;
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth++) {
    const e = current as { details?: unknown; code?: unknown; body?: unknown; metaMessages?: unknown; cause?: unknown };
    if (details === null && typeof e.details === "string") details = scrubMessage(e.details);
    if (code === null && typeof e.code === "number") code = e.code;
    const body = e.body as { method?: unknown } | undefined;
    if (method === null && body && typeof body.method === "string") method = body.method;
    // An RPC error keeps the request only as printed text ("Request body: {...}") in its meta messages.
    if (method === null && Array.isArray(e.metaMessages)) method = /"method":"([A-Za-z0-9_]+)"/.exec(e.metaMessages.join(" "))?.[1] ?? null;
    current = e.cause;
  }
  return { details, code, method };
}

export function createLogger(service: string): Logger {
  const write = (level: string, event: string, fields: Record<string, unknown>): string =>
    JSON.stringify({ t: new Date().toISOString(), service, level, event, ...clean(fields) }, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  return {
    info: (event, fields = {}) => console.log(write("info", event, fields)),
    debug: (event, fields = {}) => {
      if (DEBUG) console.log(write("debug", event, fields));
    },
    warn: (event, fields = {}) => console.warn(write("warn", event, fields)),
    error: (event, error, fields = {}) => console.error(write("error", event, { ...fields, error: errorMessage(error), name: error instanceof Error ? error.name : "unknown" })),
  };
}
