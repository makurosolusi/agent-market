import type { AuthConfig } from "./auth.config.ts";
import type { AuthStore, AuthUser, Scope } from "./auth.store.ts";
import { sha256Hex } from "./auth.crypto.ts";
import { verifyToken } from "./api.token.ts";
import { readCookie, SESSION_COOKIE } from "./session.cookie.ts";

export interface Principal {
  user: AuthUser;
  via: "session" | "token";
  scopes: Scope[] | null; // null = session (full access)
}

export const errorResponse = (status: number, code: string, message: string, headers?: HeadersInit): Response =>
  Response.json({ error: { code, message } }, { status, headers });

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** CSRF: state-changing requests must carry Origin equal to ours. Bearer-token calls carry no ambient cookie, so they are exempt. */
export function csrfBlocked(req: Request, cfg: AuthConfig): Response | null {
  if (SAFE.has(req.method)) return null;
  if (req.headers.get("authorization")?.startsWith("Bearer ")) return null;
  if (req.headers.get("origin") === cfg.origin) return null;
  return errorResponse(403, "bad_origin", "Origin header missing or not allowed");
}

/** Identifies the caller from a Bearer token or session cookie; null when anonymous, expired, banned or deactivated. */
export function authenticate(req: Request, store: AuthStore, now: number): Principal | null {
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (bearer) {
    const rec = verifyToken(store, bearer, now);
    const user = rec && store.getUser(rec.userId);
    return user && !user.bannedAt && !user.deactivatedAt ? { user, via: "token", scopes: rec.scopes } : null;
  }
  const sid = readCookie(req, SESSION_COOKIE);
  if (!sid) return null;
  const idHash = sha256Hex(sid);
  const s = store.getSession(idHash);
  if (!s) return null;
  if (s.expiresAt <= now) {
    store.deleteSession(idHash);
    return null;
  }
  const user = store.getUser(s.userId);
  return user && !user.bannedAt && !user.deactivatedAt ? { user, via: "session", scopes: null } : null;
}

/** Guard for handlers: returns the principal or the 401/403 response to send. */
export function requireAuth(
  req: Request, store: AuthStore, now: number, scope?: Scope,
): Principal | Response {
  const p = authenticate(req, store, now);
  if (!p) return errorResponse(401, "unauthorized", "Sign in required");
  if (scope && p.scopes && !p.scopes.includes(scope)) return errorResponse(403, "insufficient_scope", `Token lacks scope ${scope}`);
  return p;
}
