import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import index from "./web/index.html";
import { createApp, fetchHandler } from "./api/router.api.ts";
import { loadBuilderConfig } from "./builder/builder.limits.ts";
import { loadAuthConfig } from "./auth/auth.config.ts";
import { tokenBucket } from "./auth/rate.limit.ts";
import { openDb, sqliteAuthStore } from "./db/index.ts";
import { startPruneJob } from "./jobs/downloads.prune.ts";
import { loadSigner } from "./signing/key.store.ts";

const DEFAULT_DB_PATH = "data/market.db";
const DEFAULT_PORT = 3000;
const DEFAULT_MIN_CLIENT_VERSION = "3.0.0";
const AUTH_BURST = 30;
const AUTH_WINDOW_MS = 60_000;
const BUILDER_BURST = 3;
const DAY_MS = 86_400_000;

const env = Bun.env;
const dbPath = env.MARKET_DB_PATH ?? DEFAULT_DB_PATH;
mkdirSync(dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const store = sqliteAuthStore(db);
const signer = await loadSigner(env);
startPruneJob(db);

// ponytail: the IP-hash salt rotates by UTC day in memory; a restart also rotates it. Move to the jobs loop when it exists.
let salt = { day: -1, value: "" };
const ipSalt = (): string => {
  const day = Math.floor(Date.now() / DAY_MS);
  if (day !== salt.day) salt = { day, value: crypto.randomUUID() };
  return salt.value;
};

let auth = null;
try {
  auth = { cfg: loadAuthConfig(env), store, fetch: (u: string, i?: RequestInit) => fetch(u, i), limiter: tokenBucket(AUTH_BURST, AUTH_WINDOW_MS), ipSalt, now: Date.now };
} catch (e) {
  console.warn(`server: sign-in disabled (${(e as Error).message})`);
}

const app = createApp({
  db, signer, store, auth,
  builder: loadBuilderConfig(env), builderLimiter: tokenBucket(BUILDER_BURST, AUTH_WINDOW_MS), iconsDir: join(dirname(dbPath), "icons"),
  info: { name: env.MARKET_NAME ?? "Agent Market", url: (env.PUBLIC_ORIGIN ?? `http://localhost:${env.PORT ?? DEFAULT_PORT}`).replace(/\/+$/, ""), minClientVersion: env.MARKET_MIN_CLIENT_VERSION ?? DEFAULT_MIN_CLIENT_VERSION },
});
const api = fetchHandler(app);

const server = Bun.serve({
  port: Number(env.PORT ?? DEFAULT_PORT),
  // Specific routes win over the "/*" web fallback (client-side routing of the web UI lives behind it).
  routes: { "/*": index, "/v1/*": api, "/auth/*": api, "/.well-known/*": api, "/assets/icons/*": api },
  fetch: api,
  development: env.NODE_ENV !== "production" && { hmr: true, console: true },
});
console.log(`agent-market listening on ${server.url}`);
