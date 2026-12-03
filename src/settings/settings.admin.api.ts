/**
 * Admin side of the settings API (split from setup.api.ts):
 *   GET|PUT /v1/admin/settings  admins; sign-in keys (SIGN_IN_KEYS) are super_admin only on PUT
 *   POST /v1/admin/users        admin creates a local author account (handle + password)
 *   POST /v1/admin/claim        super_admin creates a one-time link: the Google account that signs in with it becomes super_admin
 * Every settings change writes one `setting.change` audit row naming the keys, never the values.
 */
import { loadAuthConfig, type AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { requestOrigin } from "../auth/request.origin.ts";
import { isAdmin, isSuperAdmin } from "../auth/roles.ts";
import { createLocalUser, getUserByHandle, logModeration } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { adminInputError } from "./local.admin.ts";
import { parseSettings } from "./settings.parse.ts";
import { CLAIM_TTL_MS, claimLink, issueClaim } from "./setup.claim.ts";
import { effectiveEnv, setSettings, settingsView, type SettingKey } from "./settings.store.ts";
import type { SetupDeps } from "./setup.api.ts";

/** Settings that decide who can sign in (PUBLIC_ORIGIN builds the OAuth redirect URIs): changing them can lock everyone out or open the door, so super_admin only. */
export const SIGN_IN_KEYS: readonly SettingKey[] = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_LOGIN", "LOCAL_LOGIN", "PUBLIC_ORIGIN"];

export function authCfg(d: SetupDeps): AuthConfig | null {
  try {
    return loadAuthConfig(effectiveEnv(d.db, d.env));
  } catch {
    return null; // no PUBLIC_ORIGIN yet: not set up
  }
}

/** The signed-in admin for a same-origin request, or the 401/403/503 to send. */
export function adminCaller(req: Request, d: SetupDeps, ownOrigin = false) {
  const cfg = authCfg(d);
  if (!cfg) return fail(503, "auth_disabled", "Sign-in is not configured on this market");
  const csrf = csrfBlocked(req, cfg);
  if (csrf && !ownOrigin) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  return isAdmin(p.user) ? p : fail(403, "forbidden", "Admins only");
}

/** Null when the caller is a signed-in admin sending a same-origin request; else the 401/403/503 to send. */
export const adminDenied = (req: Request, d: SetupDeps): Response | null => {
  const p = adminCaller(req, d);
  return p instanceof Response ? p : null;
};

async function putSettings(req: Request, d: SetupDeps): Promise<Response> {
  // Escape hatch for a wrong PUBLIC_ORIGIN: the cookie is host-bound (__Host-), so a request whose Origin is the very address it was sent to
  // may fix PUBLIC_ORIGIN (and only that) even though that address is not the saved origin yet.
  const seen = requestOrigin(req);
  const sent = req.headers.get("origin");
  // Only matters on the hatch (Origin is not the saved PUBLIC_ORIGIN): the same address seen as http means the proxy drops X-Forwarded-Proto.
  const noProto = !!sent && sent !== seen && sent.replace(/^https:/, "http:") === seen;
  const ownOrigin = sent === seen || noProto;
  const cfg = authCfg(d);
  const crossOrigin = !!cfg && csrfBlocked(req, cfg) !== null;
  const p = adminCaller(req, d, ownOrigin);
  if (p instanceof Response) return p;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const parsed = parseSettings(body.settings);
  if (!parsed.ok) return fail(400, "bad_field", parsed.message, { field: parsed.field });
  const keys = Object.keys(parsed.values);
  if (crossOrigin && (keys.length !== 1 || keys[0] !== "PUBLIC_ORIGIN")) return fail(403, "bad_origin", "Origin header missing or not allowed");
  if (crossOrigin && noProto) return fail(400, "proxy_proto", "Your proxy doesn't send X-Forwarded-Proto; set the Public URL by hand (or fix the proxy)");
  const locked = keys.find((k) => SIGN_IN_KEYS.includes(k as SettingKey));
  if (locked && !isSuperAdmin(p.user)) return fail(403, "forbidden", "Only a super admin can change sign-in settings", { field: locked });
  d.db.transaction(() => {
    setSettings(d.db, parsed.values);
    if (keys.length) logModeration(d.db, { actorId: p.user.id, action: "setting.change", targetKind: "setting", targetId: 0, reason: keys.join(", ") });
  })();
  d.onChange();
  return Response.json(settingsView(d.db, d.env));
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

/** One-time super-admin link for another Google account (replaces any older unused claim); audited without the token. */
function createClaim(req: Request, d: SetupDeps): Response {
  const p = adminCaller(req, d);
  if (p instanceof Response) return p;
  if (!isSuperAdmin(p.user)) return fail(403, "forbidden", "Only a super admin can create a super admin link");
  const cfg = authCfg(d)!;
  if (!(cfg.googleClientId && cfg.googleClientSecret)) return fail(409, "google_disabled", "Set up Google sign-in first");
  const url = d.db.transaction(() => {
    logModeration(d.db, { actorId: p.user.id, action: "claim.create", targetKind: "setting", targetId: 0, reason: "one-time super admin link" });
    return claimLink(cfg.origin, issueClaim(d.db, d.now()));
  })();
  return Response.json({ url, expiresAt: d.now() + CLAIM_TTL_MS }, { status: 201 });
}

export async function handleAdminSettings(req: Request, d: SetupDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = req.method;
  if (path === "/v1/admin/users" && m === "POST") return createAccount(req, d);
  if (path === "/v1/admin/claim" && m === "POST") return createClaim(req, d);
  if (path !== "/v1/admin/settings" || (m !== "GET" && m !== "PUT")) return null;
  if (m === "PUT") return putSettings(req, d);
  return adminDenied(req, d) ?? Response.json(settingsView(d.db, d.env));
}
