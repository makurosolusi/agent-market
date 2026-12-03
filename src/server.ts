import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import index from "./web/index.html";
import { createApp, fetchHandler } from "./api/router.api.ts";
import { MONACO_PREFIX, serveMonaco } from "./api/monaco.assets.ts";
import { ASSISTANT_BURST, ASSISTANT_WINDOW_MS } from "./builder/assistant.api.ts";
import { loadBuilderConfig } from "./builder/builder.limits.ts";
import { loadAuthConfig } from "./auth/auth.config.ts";
import { randomId } from "./auth/auth.crypto.ts";
import { tokenBucket } from "./auth/rate.limit.ts";
import { approveReviewOnly, openDb, sqliteAuthStore } from "./db/index.ts";
import { startPruneJob } from "./jobs/downloads.prune.ts";
import { withFirstGithubAdmin } from "./settings/local.admin.ts";
import { handleSetup } from "./settings/setup.api.ts";
import { claimLinkAtStart, claimValid, withSetupClaim } from "./settings/setup.claim.ts";
import { effectiveEnv, isSetUp, reviewRequired } from "./settings/settings.store.ts";
import { handlePage, handleSeoFile, SEO_FILE_ROUTES, type SeoDeps } from "./seo/seo.handler.ts";
import { DEFAULT_KEY_FILE, loadOrCreateSigner } from "./signing/key.store.ts";
import { version } from "../package.json";

// Only what must exist before the wizard can run is env (PORT, HOST, DATA_DIR); every other setting has a default or
// lives in the settings table (first-run wizard at /setup), and env vars only override it.
const DEFAULT_DATA_DIR = "data";
const DEFAULT_PORT = 3000;
const DEFAULT_MIN_CLIENT_VERSION = "3.0.0";
const AUTH_BURST = 30;
const AUTH_WINDOW_MS = 60_000;
const BUILDER_BURST = 3;
const OG_RENDER_BURST = 20; // uncached share-image renders per client per window; cached ones are free
const DAY_MS = 86_400_000;

const HELP = `agent-market ${version}: a marketplace for Claude Code subagents (web UI + /v1 API).

Usage: agent-market [--help | --version]

Environment: PORT (default ${DEFAULT_PORT}), HOST, DATA_DIR (default ./${DEFAULT_DATA_DIR}, relative to the working
directory), MARKET_DB_PATH. Other settings come from the first-run wizard at /setup; see the README.`;
const arg = Bun.argv[2];
if (arg === "--version" || arg === "-v") { console.log(version); process.exit(0); }
if (arg === "--help" || arg === "-h") { console.log(HELP); process.exit(0); }
if (arg) { console.error(`agent-market: unknown argument "${arg}"\n\n${HELP}`); process.exit(2); }

const env = Bun.env;
const dbPath = env.MARKET_DB_PATH || join(env.DATA_DIR || DEFAULT_DATA_DIR, "market.db");
const dataDir = dirname(dbPath);
process.umask(0o077); // the DB (settings table, incl. WAL) and the signing key hold secrets: owner-only files
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = openDb(dbPath);
chmodSync(dbPath, 0o600); // also for a DB created before the umask existed
// The Google sign-in that consumes the wizard's claim finishes setup; rebuild so pages stop redirecting to /setup.
const store = withSetupClaim(withFirstGithubAdmin(sqliteAuthStore(db), db), db, () => rebuild());
const signer = await loadOrCreateSigner(env, join(dataDir, DEFAULT_KEY_FILE));
startPruneJob(db);
// Review is off by default: bots that only waited for the review rule (queued before the switch existed) go live once; a no-op afterwards.
if (!reviewRequired(db)) {
  const published = approveReviewOnly(db, null);
  if (published) console.log(`agent-market: review is off; published ${published} bot version(s) that were waiting only for review`);
}

// ponytail: the IP-hash salt rotates by UTC day in memory; a restart also rotates it. Move to the jobs loop when it exists.
let salt = { day: -1, value: "" };
const ipSalt = (): string => {
  const day = Math.floor(Date.now() / DAY_MS);
  if (day !== salt.day) salt = { day, value: crypto.randomUUID() };
  return salt.value;
};
const authLimiter = tokenBucket(AUTH_BURST, AUTH_WINDOW_MS);
const builderLimiter = tokenBucket(BUILDER_BURST, AUTH_WINDOW_MS);
const assistantLimiter = tokenBucket(ASSISTANT_BURST, ASSISTANT_WINDOW_MS);

/** Builds the API from the current settings; called at start and after the wizard or admin saves settings. */
function buildApi() {
  const cfg = effectiveEnv(db, env);
  let auth = null;
  // Sign-in exists as soon as an origin is known (wizard step 1 saved it), so the first super admin can sign in.
  if (cfg.PUBLIC_ORIGIN) {
    try {
      auth = { cfg: loadAuthConfig(cfg), store, fetch: (u: string, i?: RequestInit) => fetch(u, i), limiter: authLimiter, ipSalt, now: Date.now,
        verifyClaim: (t: string) => claimValid(db, t, Date.now()), avatarsDir: join(dataDir, "avatars") };
    } catch (e) {
      console.warn(`server: sign-in disabled (${(e as Error).message})`);
    }
  }
  const app = createApp({
    db, signer, store, auth,
    builder: loadBuilderConfig(cfg), builderLimiter, assistantLimiter, iconsDir: join(dataDir, "icons"), env, onSettingsChange: () => rebuild(),
    info: { name: cfg.MARKET_NAME || "Agent Market", url: (cfg.PUBLIC_ORIGIN ?? `http://localhost:${env.PORT ?? DEFAULT_PORT}`).replace(/\/+$/, ""), minClientVersion: env.MARKET_MIN_CLIENT_VERSION ?? DEFAULT_MIN_CLIENT_VERSION },
  });
  return fetchHandler(app);
}

let api = buildApi();
/** After settings change (wizard, admin Settings, /dev Flags): rebuild the API and the page routes from them. */
function rebuild(): void {
  api = buildApi();
  server.reload({ routes: routes(), fetch: handle });
}
const setupToken = isSetUp(db, env) ? "" : randomId();
type Srv = Parameters<typeof api>[1];
const handle = async (req: Request, srv: Srv): Promise<Response> =>
  (await handleSetup(req, srv.requestIP(req)?.address ?? "unknown", {
    db, env, store, signer, setupToken, fetch: (u, i) => fetch(u, i), limiter: authLimiter, ipSalt, now: Date.now,
    onChange: () => rebuild(),
  })) ?? api(req, srv);

// Pages go through handlePage, which puts per-route meta (title, Open Graph, JSON-LD) into the web shell: crawlers do not run JS.
// The shell is the HTML import served at an unguessable per-process path (so it is never linked or indexed) and read back by handlePage.
const SHELL_PATH = `/_shell-${randomId()}`;
let shellHtml: string | null = null;
const seo: SeoDeps = {
  db, env, iconsDir: join(dataDir, "icons"), ogLimiter: tokenBucket(OG_RENDER_BURST, AUTH_WINDOW_MS), ipSalt,
  shell: async () => {
    if (shellHtml) return shellHtml;
    // server.fetch() skips the HTML-import routes, so the shell is read over loopback (HOST, or 127.0.0.1 when bound to every address).
    const bound = env.HOST && env.HOST !== "0.0.0.0" && env.HOST !== "::" ? env.HOST : "127.0.0.1";
    const res = await fetch(`http://${bound.includes(":") ? `[${bound}]` : bound}:${server.port}${SHELL_PATH}`);
    if (!res.ok) {
      if (server.development) return res; // the bundler's error page tells the developer what failed
      throw new Error(`web shell unavailable: answered ${res.status}`);
    }
    const html = await res.text();
    if (!server.development) shellHtml = html; // dev HMR output changes; a production build's does not
    return html;
  },
};
const seoFile = (req: Request, srv: Srv) => handleSeoFile(req, seo, srv.requestIP(req)?.address ?? "unknown");
const page = (req: Request) => handlePage(req, seo);

// Specific routes win over the "/*" web fallback (client-side routing of the web UI lives behind it).
// Until set up, every page redirects to the wizard at /setup.
const routes = () => ({
  "/*": isSetUp(db, env) ? page : () => Response.redirect("/setup", 302),
  "/setup": page,
  [SHELL_PATH]: index,
  ...Object.fromEntries(SEO_FILE_ROUTES.map((r) => [r, seoFile])),
  "/v1/*": handle, "/auth/*": handle, "/api/auth/*": handle, "/.well-known/*": handle, "/assets/icons/*": handle, "/assets/avatars/*": handle,
  [`${MONACO_PREFIX}*`]: serveMonaco,
});

const server = Bun.serve({
  port: Number(env.PORT || DEFAULT_PORT),
  hostname: env.HOST || undefined,
  routes: routes(),
  fetch: handle,
  // The compiled binary serves its prebuilt frontend; HMR needs the source tree.
  development: !Bun.isStandaloneExecutable && env.NODE_ENV !== "production" && { hmr: true, console: true },
});
console.log(`agent-market listening on ${server.url}`);
// Google set up but no super_admin yet (claim cookie lost or expired): a fresh one-time claim link.
const claimLink = claimLinkAtStart(db, env, Date.now());
if (claimLink) console.log(`agent-market: no super admin yet. Open this link in your browser and sign in with Google to become super admin: ${claimLink}`);
if (setupToken) console.log(`agent-market: not set up yet. Open ${new URL("/setup", server.url)} from this machine, or from elsewhere: ${new URL(`/setup?token=${setupToken}`, server.url)}`);
