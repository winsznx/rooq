/**
 * Runs only the competition routes, for a local web build and the end-to-end receipt test. Proofs are checked against
 * zk/circuits/target/trade_receipt.json and roots against the configured chains' pools, as the analytics service does.
 *
 *   COMPETITION_CONFIG='{...}' ORIGINS=http://localhost:3201 PORT=8799 bun run scripts/competition-dev.ts
 */
import { initCrypto } from "@rooq/private-sdk";
import { REPO_ROOT } from "../src/lib/config";
import { competitionRoutes, parseCompetitionConfig } from "../src/lib/competition";
import { CompetitionStore } from "../src/lib/competition-store";
import { startHttpServer } from "../src/lib/http";
import { createLogger } from "../src/lib/log";

const config = parseCompetitionConfig(process.env.COMPETITION_CONFIG);
if (!config) throw new Error("COMPETITION_CONFIG is required");
await initCrypto();
const log = createLogger("competition-dev");
const store = new CompetitionStore(process.env.COMPETITION_DB_PATH ?? ":memory:");
const routes = competitionRoutes({ config, store, log, circuitPath: `${REPO_ROOT}zk/circuits/target/trade_receipt.json` }, null);
const port = Number(process.env.PORT ?? 8799);
startHttpServer({ name: "competition-dev", port, hostname: "127.0.0.1", allowedOrigins: (process.env.ORIGINS ?? "").split(",").filter(Boolean), routes, log });
log.info("competition_dev_started", { port, competition: config.id });
