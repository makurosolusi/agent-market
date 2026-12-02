/**
 * First-run wizard and admin settings:
 *   GET  /v1/setup/status    public: set up?, may this caller run setup?, sign-in options, signing key fingerprint
 *   POST /v1/setup           once, before set up: localhost (no proxy headers) or the one-time X-Setup-Token
 *   POST /v1/setup/test-ai   one tiny Messages call with the given AI settings (setup caller, or admin afterwards)
 *   GET|PUT /v1/admin/settings  admins only; secrets are never returned, only set / not set
 *   POST /auth/local/login   the local admin's password sign-in
 * Null for any other path.
 */
import type { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { loadAuthConfig, type AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { ipKey, type RateLimiter } from "../auth/rate.limit.ts";
import { loadBuilderConfig } from "../builder/builder.limits.ts";
import { pingModel } from "../builder/builder.ping.ts";
import type { FetchLike } from "../builder/builder.service.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { keyFingerprint, type Signer } from "../signing/key.store.ts";
import { adminInputError, checkLocalAdmin, createLocalAdmin, sessionCookie } from "./local.admin.ts";
import { parseSettings } from "./settings.parse.ts";
import { ADMIN_FIRST_GITHUB, effectiveEnv, getSetting, isSetUp, LOCAL_ADMIN_PASSWORD_HASH, SETUP_DONE, setSettings, settingsView } from "./settings.store.ts";

export interface SetupDeps {
  db: Database;
  env: Record<string, string | undefined>;
  store: AuthStore;
  signer: Signer;
  /** One-time setup token printed at start while not set up ("" once set up). */
  setupToken: string;
  fetch: FetchLike;
  limiter: RateLimiter;
  ipSalt: () => string;
  now: () => number;
  /** Called after settings change so the server rebuilds auth and builder from them. */
  onChange: () => void;
}

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

const sameToken = (given: string, token: string): boolean =>
  token !== "" && given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));

/** Direct loopback peer (no reverse-proxy headers, which would make every visitor look local) or the one-time setup token. */
export function setupAllowed(req: Request, ip: string, token: string): boolean {
  const local = LOOPBACK.test(ip) && !req.headers.has("x-forwarded-for") && !req.headers.has("forwarded");
  return local || sameToken(req.headers.get("x-setup-token") ?? "", token);
}

/** Before an origin is configured, a state-changing setup call must come from a page on this host (blocks cross-site POSTs to localhost). */
function sameHost(req: Request): boolean {
  try {
    return new URL(req.headers.get("origin") ?? "").host === req.headers.get("host");
  } catch {
    return false; // missing or malformed Origin
  }
}

function authCfg(d: SetupDeps): AuthConfig | null {
  try {
    return loadAuthConfig(effectiveEnv(d.db, d.env));
  } catch {
    return null; // no PUBLIC_ORIGIN yet: not set up
  }
}

/** Null when the caller is a signed-in admin sending a same-origin request; else the 401/403/503 to send. */
function adminDenied(req: Request, d: SetupDeps): Response | null {
  const cfg = authCfg(d);
  if (!cfg) return fail(503, "auth_disabled", "Sign-in is not configured on this market");
  const csrf = csrfBlocked(req, cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  return p.user.role === "admin" ? null : fail(403, "forbidden", "Admins only");
}

function status(req: Request, ip: string, d: SetupDeps): Response {
  const eff = effectiveEnv(d.db, d.env);
  const setUp = isSetUp(d.db, d.env);
  const active = d.signer.chain.at(-1)!;
  return Response.json({
    setUp,
    canSetUp: !setUp && setupAllowed(req, ip, d.setupToken),
    siteName: eff.MARKET_NAME ?? null,
    githubSignIn: !!(eff.GITHUB_CLIENT_ID && eff.GITHUB_CLIENT_SECRET),
    localSignIn: getSetting(d.db, LOCAL_ADMIN_PASSWORD_HASH) !== null,
    signingKey: { keyId: active.keyId, publicKey: active.publicKey, fingerprint: keyFingerprint(active.publicKey) },
  });
}

async function setup(req: Request, ip: string, d: SetupDeps): Promise<Response> {
  if (isSetUp(d.db, d.env)) return fail(409, "already_set_up", "This market is already set up; admins change settings under Settings");
  if (!setupAllowed(req, ip, d.setupToken)) return fail(403, "setup_forbidden", "Run setup from localhost, or open the setup link with the token printed in the server console");
  if (!sameHost(req)) return fail(403, "bad_origin", "Origin header missing or not this host");
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const parsed = parseSettings(body.settings);
  if (!parsed.ok) return fail(400, "bad_field", parsed.message, { field: parsed.field });
  const merged = { ...effectiveEnv(d.db, d.env), ...parsed.values };
  if (!merged.PUBLIC_ORIGIN) return fail(400, "bad_field", "PUBLIC_ORIGIN is required", { field: "PUBLIC_ORIGIN" });
  const admin = body.admin as { handle?: unknown; password?: unknown } | null | undefined;
  if (!admin && !(merged.GITHUB_CLIENT_ID && merged.GITHUB_CLIENT_SECRET)) {
    return fail(400, "bad_field", "Create a local admin, or configure GitHub sign-in so the first GitHub user becomes admin", { field: "admin" });
  }
  const bad = admin ? adminInputError(admin.handle, admin.password) : null;
  if (bad) return fail(400, "bad_field", bad.message, { field: bad.field });

  const hash = admin ? await Bun.password.hash(admin.password as string) : null;
  const adminId = d.db.transaction((): number | null => {
    setSettings(d.db, { ...parsed.values, [SETUP_DONE]: "1" });
    if (admin) return createLocalAdmin(d.db, admin.handle as string, hash!);
    setSettings(d.db, { [ADMIN_FIRST_GITHUB]: "1" });
    return null;
  })();
  d.onChange();
  const headers: HeadersInit = adminId === null ? {} : { "Set-Cookie": sessionCookie(d.store, authCfg(d)!, adminId, d.now()) };
  return Response.json(settingsView(d.db, d.env), { headers });
}

async function testAi(req: Request, d: SetupDeps): Promise<Response> {
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const parsed = parseSettings(body.settings);
  if (!parsed.ok) return fail(400, "bad_field", parsed.message, { field: parsed.field });
  const c = loadBuilderConfig({ ...effectiveEnv(d.db, d.env), ...parsed.values });
  if (!c) return fail(400, "bad_field", "Enter an API key first", { field: "ANTHROPIC_API_KEY" });
  return Response.json(await pingModel(c, d.fetch));
}

async function localLogin(req: Request, ip: string, d: SetupDeps): Promise<Response> {
  const cfg = authCfg(d);
  if (!cfg) return fail(503, "auth_disabled", "Sign-in is not configured on this market");
  const csrf = csrfBlocked(req, cfg);
  if (csrf) return csrf;
  if (!d.limiter.take(ipKey(ip, d.ipSalt()), d.now())) return fail(429, "rate_limited", "Too many sign-in attempts; wait a minute");
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const id = await checkLocalAdmin(d.db, body.handle, body.password);
  if (id === null) return fail(401, "bad_credentials", "Wrong handle or password");
  return new Response(null, { status: 204, headers: { "Set-Cookie": sessionCookie(d.store, cfg, id, d.now()) } });
}

export async function handleSetup(req: Request, ip: string, d: SetupDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = req.method;
  if (path === "/v1/setup/status" && m === "GET") return status(req, ip, d);
  if (path === "/v1/setup" && m === "POST") return setup(req, ip, d);
  if (path === "/auth/local/login" && m === "POST") return localLogin(req, ip, d);
  if (path === "/v1/setup/test-ai" && m === "POST") {
    const denied = isSetUp(d.db, d.env) ? adminDenied(req, d)
      : !setupAllowed(req, ip, d.setupToken) || !sameHost(req) ? fail(403, "setup_forbidden", "Not allowed to run setup from here") : null;
    return denied ?? testAi(req, d);
  }
  if (path === "/v1/admin/settings" && (m === "GET" || m === "PUT")) {
    const denied = adminDenied(req, d);
    if (denied) return denied;
    if (m === "GET") return Response.json(settingsView(d.db, d.env));
    const body = await readBody(req);
    if (body instanceof Response) return body;
    const parsed = parseSettings(body.settings);
    if (!parsed.ok) return fail(400, "bad_field", parsed.message, { field: parsed.field });
    setSettings(d.db, parsed.values);
    d.onChange();
    return Response.json(settingsView(d.db, d.env));
  }
  return null;
}
