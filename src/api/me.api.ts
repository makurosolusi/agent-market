import type { Database } from "bun:sqlite";
import type { AuthDeps } from "../auth/auth.routes.ts";
import { LastSuperAdminError, type AuthUser } from "../auth/auth.store.ts";
import { clampLimit, decodeCursor, toPage } from "../db/db.page.ts";
import { authenticate, csrfBlocked, errorResponse, requireAuth } from "../auth/auth.guard.ts";
import { issueToken, MAX_TOKENS_PER_USER, parseScopes } from "../auth/api.token.ts";
import { clearCookie, SESSION_COOKIE } from "../auth/session.cookie.ts";

const NAME_MAX = 80;
const publicUser = (u: AuthUser) => ({
  id: u.id, handle: u.handle, displayName: u.displayName, avatarUrl: u.avatarUrl, email: u.email, role: u.role, showHiresPublic: u.showHiresPublic, handleLocked: u.handleLocked, createdAt: u.createdAt ?? null,
});
const readJson = async (req: Request): Promise<Record<string, unknown> | null> => {
  const b = await req.json().catch(() => null);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};

/** GET /v1/session: always 200 `{ user }` (null when signed out or sign-in is off), so the web shell can ask who is here without a 401 console error. */
export function sessionApi(req: Request, auth: AuthDeps | null): Response {
  const p = auth ? authenticate(req, auth.store, auth.now()) : null;
  return Response.json({ user: p ? publicUser(p.user) : null }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Handles /v1/me, /v1/me/tokens and POST /v1/me/logout-all; returns null for other paths. Token management needs a session, not a token. */
export async function handleMe(req: Request, d: AuthDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = path.match(/^\/v1\/me(?:\/tokens(?:\/(\d+))?|\/logout-all)?$/);
  if (!m) return null;
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const now = d.now();
  const p = requireAuth(req, d.store, now);
  if (p instanceof Response) return p;
  const { user } = p;
  const isTokens = path.includes("/tokens");

  if (path.endsWith("/logout-all")) {
    if (req.method !== "POST") return errorResponse(405, "method_not_allowed", "Method not allowed");
    d.store.deleteSessionsForUser(user.id);
    return new Response(null, { status: 204, headers: { "Set-Cookie": clearCookie(SESSION_COOKIE) } });
  }

  if (!isTokens) {
    if (req.method === "GET") return Response.json(publicUser(user));
    if (req.method === "PATCH") {
      const b = await readJson(req);
      if (!b) return errorResponse(400, "bad_body", "JSON object expected");
      const patch: { showHiresPublic?: boolean; displayName?: string } = {};
      if ("handle" in b) {
        const h = typeof b.handle === "string" ? b.handle.trim() : "";
        if (h !== user.handle) {
          const r = d.store.setHandle(user.id, h);
          if (r === "invalid") return errorResponse(400, "bad_field", "handle must be 1-39 letters, digits or hyphens, not starting or ending with a hyphen");
          if (r === "locked") return errorResponse(409, "handle_locked", "The handle is frozen after your first published version");
          if (r === "taken") return errorResponse(409, "handle_taken", "That handle is already taken");
        }
      }
      if ("showHiresPublic" in b) {
        if (typeof b.showHiresPublic !== "boolean") return errorResponse(400, "bad_field", "must be boolean");
        patch.showHiresPublic = b.showHiresPublic;
      }
      if ("displayName" in b) {
        const n = typeof b.displayName === "string" ? b.displayName.trim() : "";
        if (!n || n.length > NAME_MAX) return errorResponse(400, "bad_field", `displayName 1-${NAME_MAX} chars`);
        patch.displayName = n;
      }
      return Response.json(publicUser(d.store.updateUser(user.id, patch)));
    }
    if (req.method === "DELETE") {
      try {
        d.store.deleteAccount(user.id);
      } catch (e) {
        if (e instanceof LastSuperAdminError) return errorResponse(409, "last_super_admin", "You are the only super admin: promote someone else before deleting this account");
        throw e;
      }
      return new Response(null, { status: 204, headers: { "Set-Cookie": clearCookie(SESSION_COOKIE) } });
    }
    return errorResponse(405, "method_not_allowed", "Method not allowed");
  }

  if (p.via !== "session") return errorResponse(403, "session_required", "Manage tokens from a signed-in browser session");

  if (req.method === "GET" && !m[1]) return Response.json({ tokens: d.store.listTokens(user.id).filter((t) => !t.revokedAt) });
  if (req.method === "POST" && !m[1]) {
    const b = await readJson(req);
    const name = typeof b?.name === "string" ? b.name.trim() : "";
    const scopes = parseScopes(b?.scopes ?? ["publish"]);
    if (!name || name.length > NAME_MAX) return errorResponse(400, "bad_field", `name 1-${NAME_MAX} chars`);
    if (!scopes) return errorResponse(400, "bad_field", "scopes must be publish and/or read-private");
    if (d.store.listTokens(user.id).filter((t) => !t.revokedAt).length >= MAX_TOKENS_PER_USER) {
      return errorResponse(409, "too_many_tokens", `At most ${MAX_TOKENS_PER_USER} active tokens`);
    }
    const { token, record } = issueToken(d.store, user.id, name, scopes, now);
    return Response.json({ token, ...record }, { status: 201 }); // plaintext shown once
  }
  if (req.method === "DELETE" && m[1]) {
    return d.store.revokeToken(user.id, Number(m[1]), now)
      ? new Response(null, { status: 204 })
      : errorResponse(404, "not_found", "Token not found");
  }
  return errorResponse(405, "method_not_allowed", "Method not allowed");
}

/** One hired agent as the profile lists it. */
export interface MyHire { id: string; title: string; version: string; firstAt: string; lastAt: string }

export interface MyHiresDeps { db: Database; cfg: AuthDeps["cfg"]; store: AuthDeps["store"]; now: () => number }

/** GET /v1/me/hires?cursor&limit: the signed-in user's own hires, newest first (always the user's own; privacy only affects the public list). */
export function handleMyHires(req: Request, d: MyHiresDeps): Response | null {
  const url = new URL(req.url);
  if (url.pathname !== "/v1/me/hires") return null;
  if (req.method !== "GET") return errorResponse(405, "method_not_allowed", "Method not allowed");
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  let c;
  try { c = decodeCursor(url.searchParams.get("cursor"), 2); } catch { return errorResponse(400, "bad_param", "Invalid cursor"); }
  const rawLimit = url.searchParams.get("limit");
  const limit = clampLimit(rawLimit === null ? null : Number(rawLimit));
  const rows = d.db.query(
    `SELECT au.handle || '/' || a.slug AS id, a.title, h.version, h.first_at AS firstAt, h.last_at AS lastAt, h.agent_id AS agentId
     FROM hires h JOIN agents a ON a.id = h.agent_id JOIN users au ON au.id = a.author_id
     WHERE h.user_id = ? AND a.status != 'removed' AND (h.last_at < ? OR (h.last_at = ? AND h.agent_id < ?))
     ORDER BY h.last_at DESC, h.agent_id DESC LIMIT ?`,
  ).all(p.user.id, c ? String(c[0]) : "\uffff", c ? String(c[0]) : "\uffff", c ? Number(c[1]) : Number.MAX_SAFE_INTEGER, limit + 1) as (MyHire & { agentId: number })[];
  const page = toPage(rows, limit, (h) => [h.lastAt, h.agentId]);
  const total = (d.db.query("SELECT count(*) AS n FROM hires h JOIN agents a ON a.id = h.agent_id WHERE h.user_id = ? AND a.status != 'removed'").get(p.user.id) as { n: number }).n;
  return Response.json({ items: page.items.map(({ agentId: _a, ...h }) => h), nextCursor: page.nextCursor, total });
}
