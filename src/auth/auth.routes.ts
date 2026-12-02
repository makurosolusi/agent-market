import type { AuthConfig } from "./auth.config.ts";
import type { AuthStore } from "./auth.store.ts";
import { randomId, sha256Hex } from "./auth.crypto.ts";
import { authorizeUrl, fetchGithubProfile, type Fetch } from "./github.oauth.ts";
import { clearCookie, readCookie, SESSION_COOKIE, setCookie, TX_COOKIE } from "./session.cookie.ts";
import { csrfBlocked, errorResponse } from "./auth.guard.ts";
import { ipKey, type RateLimiter } from "./rate.limit.ts";

export interface AuthDeps {
  cfg: AuthConfig;
  store: AuthStore;
  fetch: Fetch;
  limiter: RateLimiter; // shared by all auth endpoints
  ipSalt: () => string; // daily-rotated, in memory
  now: () => number;
}

const TX_TTL_SEC = 600;

/** Handles /auth/*; returns null for other paths. `ip` comes from server.requestIP (behind Caddy: forwarded header). */
export async function handleAuth(req: Request, ip: string, d: AuthDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (!path.startsWith("/auth/")) return null;
  const now = d.now();
  if (!d.limiter.take(ipKey(ip, d.ipSalt()), now)) {
    return errorResponse(429, "rate_limited", "Too many auth requests", { "Retry-After": "60" });
  }

  if (path.startsWith("/auth/github/") && !d.cfg.githubLogin) return errorResponse(404, "not_found", "Unknown auth route");
  if (path.startsWith("/auth/github/") && !(d.cfg.githubClientId && d.cfg.githubClientSecret)) {
    return errorResponse(503, "github_disabled", "GitHub sign-in is not configured on this market; an admin can set it up under Settings");
  }

  if (path === "/auth/github/login" && req.method === "GET") {
    const state = randomId();
    const verifier = randomId();
    return new Response(null, {
      status: 302,
      headers: [
        ["Location", authorizeUrl(d.cfg, state, verifier)],
        ["Set-Cookie", setCookie(TX_COOKIE, `${state}.${verifier}`, TX_TTL_SEC)],
      ],
    });
  }

  if (path === "/auth/github/callback" && req.method === "GET") {
    const url = new URL(req.url);
    const [state, verifier] = (readCookie(req, TX_COOKIE) ?? "").split(".");
    const code = url.searchParams.get("code");
    if (!state || !verifier || !code || url.searchParams.get("state") !== state) {
      return errorResponse(400, "bad_state", "OAuth state mismatch or missing", { "Set-Cookie": clearCookie(TX_COOKIE) });
    }
    let profile;
    try {
      profile = await fetchGithubProfile(d.cfg, d.fetch, code, verifier);
    } catch (e) {
      console.error("auth: github login failed:", (e as Error).message);
      return errorResponse(502, "github_error", "GitHub sign-in failed", { "Set-Cookie": clearCookie(TX_COOKIE) });
    }
    const user = d.store.upsertUser(profile);
    if (user.bannedAt) return errorResponse(403, "banned", "Account is banned", { "Set-Cookie": clearCookie(TX_COOKIE) });
    const sid = randomId();
    d.store.createSession({ idHash: sha256Hex(sid), userId: user.id, expiresAt: now + d.cfg.sessionTtlMs, createdAt: now });
    return new Response(null, {
      status: 302,
      headers: [
        ["Location", "/"],
        ["Set-Cookie", clearCookie(TX_COOKIE)],
        ["Set-Cookie", setCookie(SESSION_COOKIE, sid, Math.floor(d.cfg.sessionTtlMs / 1000))],
      ],
    });
  }

  if (path === "/auth/logout" && req.method === "POST") {
    const blocked = csrfBlocked(req, d.cfg);
    if (blocked) return blocked;
    const sid = readCookie(req, SESSION_COOKIE);
    if (sid) d.store.deleteSession(sha256Hex(sid));
    return new Response(null, { status: 204, headers: { "Set-Cookie": clearCookie(SESSION_COOKIE) } });
  }
  return errorResponse(404, "not_found", "Unknown auth route");
}
