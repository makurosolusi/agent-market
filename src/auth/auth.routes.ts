import type { AuthConfig } from "./auth.config.ts";
import type { AuthStore } from "./auth.store.ts";
import { randomId, sha256Hex } from "./auth.crypto.ts";
import { storeGoogleAvatar } from "./avatar.store.ts";
import { authorizeUrl, fetchGithubProfile, type Fetch } from "./github.oauth.ts";
import { GOOGLE_CALLBACK_PATH, googleAuthorizeUrl, googleSignIn, isAuthPath, LEGACY_GOOGLE_CALLBACK_PATH, OidcError, oidcProvider } from "./google.oidc.ts";
import { jwksCache, type JwksCache } from "./jwks.cache.ts";
import { blocked, landing, refusal, safeNext, signIn } from "./auth.signin.ts";
import { CLAIM_COOKIE, clearCookie, readCookie, SESSION_COOKIE, setCookie, TX_COOKIE } from "./session.cookie.ts";
import { authenticate, csrfBlocked, errorResponse } from "./auth.guard.ts";
import { ipKey, type RateLimiter } from "./rate.limit.ts";
import { requestOrigin, toPublicOrigin } from "./request.origin.ts";

export interface AuthDeps {
  cfg: AuthConfig;
  store: AuthStore;
  fetch: Fetch;
  limiter: RateLimiter; // shared by all auth endpoints
  ipSalt: () => string; // daily-rotated, in memory
  now: () => number;
  /** True when `token` is the live one-time super-admin claim from the wizard (src/settings/setup.claim.ts). Omitted = no claims. */
  verifyClaim?: (token: string) => boolean;
  /** Where Google pictures are cached (<data dir>/avatars). Omitted = no avatars (bot face fallback). */
  avatarsDir?: string;
}

const TX_TTL_SEC = 600;
const CLAIM_TTL_SEC = 86_400;
const jwksByDeps = new WeakMap<AuthDeps, JwksCache>();

/** Browser navigations get a page with a way back to sign-in; API clients keep the JSON error. Logs only the reason and the two origins. */
function badState(req: Request, d: AuthDeps, reason: "no_cookie" | "state_differs", clear: string): Response {
  const seen = requestOrigin(req);
  const mismatch = new URL(seen).host !== new URL(d.cfg.origin).host;
  console.warn(`auth: bad_state (${reason}, origin_mismatch=${mismatch}): callback seen on ${seen}, PUBLIC_ORIGIN is ${d.cfg.origin}`);
  if (!(req.headers.get("accept") ?? "").includes("text/html")) return errorResponse(400, "bad_state", "OAuth state mismatch or missing", { "Set-Cookie": clear });
  return refusal(400, "Sign-in expired", "Sign-in expired or was started on another address. Try again.", [clear], { href: d.cfg.origin + "/login", label: "Back to sign-in" });
}

async function googleCallback(req: Request, d: AuthDeps): Promise<Response> {
  const url = new URL(req.url);
  const [state, verifier, nonce, next64] = (readCookie(req, TX_COOKIE) ?? "").split(".");
  const code = url.searchParams.get("code");
  const clear = [clearCookie(TX_COOKIE)];
  if (!state || !verifier || !nonce || !code || url.searchParams.get("state") !== state) {
    return badState(req, d, !state || !verifier || !nonce ? "no_cookie" : "state_differs", clear[0]!);
  }
  const provider = oidcProvider(d.cfg);
  let jwks = jwksByDeps.get(d);
  if (!jwks) jwksByDeps.set(d, (jwks = jwksCache(provider.jwksUri, d.fetch, d.now)));
  let id;
  try {
    id = await googleSignIn({ cfg: d.cfg, provider, jwks, fetch: d.fetch, code, verifier, nonce, nowMs: d.now() });
  } catch (e) {
    console.error("auth: google login failed:", (e as Error).message);
    if (e instanceof OidcError && e.code === "email_unverified") return refusal(403, "Email not verified", "Verify the email address of your Google account, then sign in again.", clear);
    return errorResponse(502, "google_error", "Google sign-in failed", { "Set-Cookie": clear[0]! });
  }
  const avatarUrl = d.avatarsDir ? await storeGoogleAvatar(id.picture, d.avatarsDir, d.fetch) : null;
  const claim = readCookie(req, CLAIM_COOKIE);
  if (claim) clear.push(clearCookie(CLAIM_COOKIE));
  // Synchronous from the claim check to the upsert (which deletes the claim), so it is consumed exactly once.
  const claimSuperAdmin = !!claim && !!d.verifyClaim?.(claim);
  const user = d.store.upsertGoogleUser({ sub: id.sub, email: id.email, displayName: id.name, avatarUrl, claimSuperAdmin });
  const next = next64 ? safeNext(Buffer.from(next64, "base64url").toString("utf8"), d.cfg.origin) : null;
  return blocked(user, clear) ?? signIn(req, d, user, landing(user, next), clear);
}

/** Handles /auth/* and the Google callback (GOOGLE_CALLBACK_PATH); returns null for other paths. `ip` comes from server.requestIP (behind Caddy: forwarded header). */
export async function handleAuth(req: Request, ip: string, d: AuthDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  if (!isAuthPath(path)) return null;
  const now = d.now();
  if (!d.limiter.take(ipKey(ip, d.ipSalt()), now)) {
    return errorResponse(429, "rate_limited", "Too many auth requests", { "Retry-After": "60" });
  }

  if ((path.startsWith("/auth/google/") || path === GOOGLE_CALLBACK_PATH) && !(d.cfg.googleClientId && d.cfg.googleClientSecret)) {
    return errorResponse(503, "google_disabled", "Google sign-in is not configured on this market; an admin can set it up under Settings");
  }
  // Login must start on PUBLIC_ORIGIN: the redirect_uri is built from it and the __Host- transaction cookie only exists on the host that set it.
  if ((path === "/auth/google/login" || path === "/auth/github/login") && req.method === "GET") {
    const away = toPublicOrigin(req, d.cfg);
    if (away) return away;
  }
  if (path === "/auth/google/login" && req.method === "GET") {
    const t = { state: randomId(), nonce: randomId(), verifier: randomId() };
    const next = safeNext(url.searchParams.get("next"), d.cfg.origin) ?? "";
    return new Response(null, {
      status: 302,
      headers: [
        ["Location", googleAuthorizeUrl(d.cfg, oidcProvider(d.cfg), t)],
        ["Set-Cookie", setCookie(TX_COOKIE, `${t.state}.${t.verifier}.${t.nonce}.${Buffer.from(next).toString("base64url")}`, TX_TTL_SEC)],
      ],
    });
  }
  if ((path === GOOGLE_CALLBACK_PATH || path === LEGACY_GOOGLE_CALLBACK_PATH) && req.method === "GET") return googleCallback(req, d);
  // Console claim link (printed at start while no super_admin exists): binds the claim to this browser, then signs in.
  if (path === "/auth/google/claim" && req.method === "GET") {
    const token = url.searchParams.get("token") ?? "";
    if (!/^[\w-]{20,100}$/.test(token)) return errorResponse(400, "bad_claim", "Malformed claim link");
    return new Response(null, { status: 302, headers: [["Location", "/auth/google/login"], ["Set-Cookie", setCookie(CLAIM_COOKIE, token, CLAIM_TTL_SEC)]] });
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
      headers: [["Location", authorizeUrl(d.cfg, state, verifier)], ["Set-Cookie", setCookie(TX_COOKIE, `${state}.${verifier}`, TX_TTL_SEC)]],
    });
  }
  if (path === "/auth/github/callback" && req.method === "GET") {
    const [state, verifier] = (readCookie(req, TX_COOKIE) ?? "").split(".");
    const code = url.searchParams.get("code");
    const clear = [clearCookie(TX_COOKIE)];
    if (!state || !verifier || !code || url.searchParams.get("state") !== state) {
      return badState(req, d, !state || !verifier ? "no_cookie" : "state_differs", clear[0]!);
    }
    let profile;
    try {
      profile = await fetchGithubProfile(d.cfg, d.fetch, code, verifier);
    } catch (e) {
      console.error("auth: github login failed:", (e as Error).message);
      return errorResponse(502, "github_error", "GitHub sign-in failed", { "Set-Cookie": clear[0]! });
    }
    const user = d.store.upsertUser(profile);
    return blocked(user, clear) ?? signIn(req, d, user, "/", clear);
  }

  if ((path === "/auth/logout" || path === "/auth/logout-all") && req.method === "POST") {
    const csrf = csrfBlocked(req, d.cfg);
    if (csrf) return csrf;
    const sid = readCookie(req, SESSION_COOKIE);
    if (path === "/auth/logout-all") {
      const p = authenticate(req, d.store, now);
      if (!p || p.via !== "session") return errorResponse(401, "unauthorized", "Sign in required");
      d.store.deleteSessionsForUser(p.user.id);
    } else if (sid) d.store.deleteSession(sha256Hex(sid));
    return new Response(null, { status: 204, headers: { "Set-Cookie": clearCookie(SESSION_COOKIE) } });
  }
  return errorResponse(404, "not_found", "Unknown auth route");
}
