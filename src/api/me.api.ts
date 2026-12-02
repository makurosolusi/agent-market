import type { AuthDeps } from "../auth/auth.routes.ts";
import type { AuthUser } from "../auth/auth.store.ts";
import { csrfBlocked, errorResponse, requireAuth } from "../auth/auth.guard.ts";
import { issueToken, MAX_TOKENS_PER_USER, parseScopes } from "../auth/api.token.ts";
import { clearCookie, SESSION_COOKIE } from "../auth/session.cookie.ts";

const NAME_MAX = 80;
const publicUser = (u: AuthUser) => ({
  id: u.id, handle: u.handle, displayName: u.displayName, avatarUrl: u.avatarUrl, role: u.role, showHiresPublic: u.showHiresPublic,
});
const readJson = async (req: Request): Promise<Record<string, unknown> | null> => {
  const b = await req.json().catch(() => null);
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};

/** Handles /v1/me and /v1/me/tokens; returns null for other paths. Token management needs a session, not a token. */
export async function handleMe(req: Request, d: AuthDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = path.match(/^\/v1\/me(?:\/tokens(?:\/(\d+))?)?$/);
  if (!m) return null;
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const now = d.now();
  const p = requireAuth(req, d.store, now);
  if (p instanceof Response) return p;
  const { user } = p;
  const isTokens = path.includes("/tokens");

  if (!isTokens) {
    if (req.method === "GET") return Response.json(publicUser(user));
    if (req.method === "PATCH") {
      const b = await readJson(req);
      if (!b) return errorResponse(400, "bad_body", "JSON object expected");
      const patch: { showHiresPublic?: boolean; displayName?: string } = {};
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
      d.store.deleteAccount(user.id);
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
