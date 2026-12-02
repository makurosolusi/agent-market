/**
 * First-run wizard and admin settings:
 *   GET  /v1/setup/status    public: set up?, may this caller run setup?, sign-in options, signing key fingerprint
 *   POST /v1/setup           once, before set up: localhost (no proxy headers) or the one-time X-Setup-Token
 *                            (Google and no local admin: sets the one-time super-admin claim cookie, see setup.claim.ts)
 *   POST /v1/setup/test-ai   one tiny Messages call with the given AI settings (setup caller, or admin afterwards)
 *   GET|PUT /v1/admin/settings  admins only; secrets are never returned, only set / not set
 *   POST /v1/admin/users     admin creates a local author account (handle + password)
 *   POST /auth/local/login   password sign-in for local accounts (the admin and authors)
 * Null for any other path.
 */
import type { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { loadAuthConfig, type AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { isAdmin } from "../auth/roles.ts";
import { CLAIM_COOKIE, setCookie } from "../auth/session.cookie.ts";
import { ipKey, type RateLimiter } from "../auth/rate.limit.ts";
import { loadBuilderConfig } from "../builder/builder.limits.ts";
import { pingModel } from "../builder/builder.ping.ts";
import type { FetchLike } from "../builder/builder.service.ts";
import { createLocalUser, getUserByHandle } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { keyFingerprint, type Signer } from "../signing/key.store.ts";
import { adminInputError, checkLocalLogin, createLocalAdmin, sessionCookie } from "./local.admin.ts";
import { CLAIM_TTL_MS, issueClaim } from "./setup.claim.ts";
import { parseSettings } from "./settings.parse.ts";
import { effectiveEnv, isSetUp, localLoginOn, SETUP_DONE, setSettings, settingsView } from "./settings.store.ts";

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
  return isAdmin(p.user) ? null : fail(403, "forbidden", "Admins only");
}

function status(req: Request, ip: string, d: SetupDeps): Response {
  const eff = effectiveEnv(d.db, d.env);
  const setUp = isSetUp(d.db, d.env);
  const active = d.signer.chain.at(-1)!;
  return Response.json({
    setUp,
    canSetUp: !setUp && setupAllowed(req, ip, d.setupToken),
    siteName: eff.MARKET_NAME ?? null,
    googleSignIn: !!(eff.GOOGLE_CLIENT_ID && eff.GOOGLE_CLIENT_SECRET),
    githubSignIn: eff.GITHUB_LOGIN === "on" && !!(eff.GITHUB_CLIENT_ID && eff.GITHUB_CLIENT_SECRET),
    localSignIn: localLoginOn(d.db, d.env),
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
  // Google sign-in (the first sign-in with the claim cookie becomes super_admin) or a local password admin.
  const admin = body.admin as { handle?: unknown; password?: unknown } | null | undefined;
  if (!admin) {
    if (!(merged.GOOGLE_CLIENT_ID && merged.GOOGLE_CLIENT_SECRET)) {
      return fail(400, "bad_field", "Set up Google sign-in (client id and secret) or use a local password admin", { field: "GOOGLE_CLIENT_ID" });
    }
    const claim = d.db.transaction(() => {
      setSettings(d.db, { ...parsed.values, [SETUP_DONE]: "1" });
      return issueClaim(d.db, d.now());
    })();
    d.onChange();
    return Response.json(settingsView(d.db, d.env), { headers: { "Set-Cookie": setCookie(CLAIM_COOKIE, claim, CLAIM_TTL_MS / 1000) } });
  }
  const bad = adminInputError(admin.handle, admin.password);
  if (bad) return fail(400, "bad_field", bad.message, { field: bad.field });

  const hash = await Bun.password.hash(admin.password as string);
  const adminId = d.db.transaction(() => {
    setSettings(d.db, { ...parsed.values, [SETUP_DONE]: "1" });
    return createLocalAdmin(d.db, admin.handle as string, hash);
  })();
  d.onChange();
  return Response.json(settingsView(d.db, d.env), { headers: { "Set-Cookie": sessionCookie(d.store, authCfg(d)!, adminId, d.now()) } });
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
  if (!localLoginOn(d.db, d.env)) return fail(403, "local_login_off", "Password sign-in is turned off on this market; sign in with Google");
  if (!d.limiter.take(ipKey(ip, d.ipSalt()), d.now())) return fail(429, "rate_limited", "Too many sign-in attempts; wait a minute");
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const id = await checkLocalLogin(d.db, body.handle, body.password);
  if (id === null) return fail(401, "bad_credentials", "Wrong handle or password");
  return new Response(null, { status: 204, headers: { "Set-Cookie": sessionCookie(d.store, cfg, id, d.now()) } });
}

/** Admin creates an author account (handle + password) so people can publish while GitHub sign-in is off. */
async function createAccount(req: Request, d: SetupDeps): Promise<Response> {
  const denied = adminDenied(req, d);
  if (denied) return denied;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const bad = adminInputError(body.handle, body.password);
  if (bad) return fail(400, "bad_field", bad.message.replace("admin ", ""), { field: bad.field.replace("admin.", "") });
  if (getUserByHandle(d.db, body.handle as string)) return fail(409, "handle_taken", "That handle is already taken");
  const u = createLocalUser(d.db, body.handle as string, await Bun.password.hash(body.password as string));
  return Response.json({ id: u.id, handle: u.handle }, { status: 201 });
}

export async function handleSetup(req: Request, ip: string, d: SetupDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = req.method;
  if (path === "/v1/setup/status" && m === "GET") return status(req, ip, d);
  if (path === "/v1/setup" && m === "POST") return setup(req, ip, d);
  if (path === "/auth/local/login" && m === "POST") return localLogin(req, ip, d);
  if (path === "/v1/admin/users" && m === "POST") return createAccount(req, d);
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
