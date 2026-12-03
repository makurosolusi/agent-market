/** Google sign-in callback: exchanges each authorization code at most once and answers a repeated hit of the same callback without a second exchange. */
import type { AuthDeps } from "./auth.routes.ts";
import { errorResponse, authenticate } from "./auth.guard.ts";
import { sha256Hex } from "./auth.crypto.ts";
import { storeGoogleAvatar } from "./avatar.store.ts";
import { googleSignIn, OidcError, oidcProvider } from "./google.oidc.ts";
import { jwksCache, type JwksCache } from "./jwks.cache.ts";
import { blocked, landing, refusal, safeNext, signIn } from "./auth.signin.ts";
import { CLAIM_COOKIE, clearCookie, readCookie, TX_COOKIE } from "./session.cookie.ts";
import { requestOrigin } from "./request.origin.ts";

/** Upper bound on remembered callbacks; the oldest is evicted first. */
const USED_MAX = 1000;
/** How long a finished callback is remembered, so refresh / back / a proxy retry of the same URL is recognised. */
const USED_TTL_MS = 300_000;
/** A Google authorization code lives ~10 min; a sign-in older than this when Google says invalid_grant counts as "expired". */
const CODE_EXPIRES_MS = 540_000;

const jwksByDeps = new WeakMap<AuthDeps, JwksCache>();
interface Used { at: number; /** sha256 of the whole transaction cookie that started this callback: only that browser may get the answer replayed. */ tx: string; res: Promise<Response> }
/** state -> the first callback's answer (a promise: a concurrent duplicate waits for it). Insertion order = time order. In memory, per process; a restart only forgets, it never allows a second exchange. */
const usedByDeps = new WeakMap<AuthDeps, Map<string, Used>>();

const retryHref = (d: AuthDeps, next: string | null): string =>
  `${d.cfg.origin}/auth/google/login${next ? `?next=${encodeURIComponent(next).replace(/'/g, "%27")}` : ""}`;

const wantsHtml = (req: Request): boolean => (req.headers.get("accept") ?? "").includes("text/html");

/** Browser navigations get a page with a one-click way back to sign-in; API clients keep the JSON error. */
function expired(req: Request, d: AuthDeps, status: number, code: string, message: string, cookies: string[], next: string | null): Response {
  if (!wantsHtml(req)) return errorResponse(status, code, message, cookies.map((c): [string, string] => ["Set-Cookie", c]));
  return refusal(status, "Sign-in expired", "Sign-in expired or was already used. Try again.", cookies, { href: retryHref(d, next), label: "Try again" });
}

/** Logs only the two origins and a reason; never the code, state or cookie. */
export function badState(req: Request, d: AuthDeps, reason: "no_cookie" | "state_differs", clear: string): Response {
  const seen = requestOrigin(req);
  const mismatch = new URL(seen).host !== new URL(d.cfg.origin).host;
  console.warn(`auth: bad_state (${reason}, origin_mismatch=${mismatch}): callback seen on ${seen}, PUBLIC_ORIGIN is ${d.cfg.origin}`);
  if (!wantsHtml(req)) return errorResponse(400, "bad_state", "OAuth state mismatch or missing", { "Set-Cookie": clear });
  return refusal(400, "Sign-in expired", "Sign-in expired or was started on another address. Try again.", [clear], { href: d.cfg.origin + "/login", label: "Back to sign-in" });
}

/** Why Google refused the code: a wrong verifier / redirect_uri (mismatch), an old sign-in (expired), else the code was already used. */
function grantReason(e: OidcError, ageMs: number | null): "mismatch" | "expired" | "reused" {
  if (/verifier|redirect|pkce/i.test(e.detail)) return "mismatch";
  return ageMs !== null && ageMs > CODE_EXPIRES_MS ? "expired" : "reused";
}

/**
 * A second hit of a callback whose state was already handled. A signed-in browser goes on to its own landing page; the browser
 * that holds the same transaction cookie gets the first answer; anyone else (state and cookie are both request-supplied) gets a retry page.
 */
async function repeat(req: Request, d: AuthDeps, prior: Used, txCookie: string | null, next64: string | undefined, clear: string[]): Promise<Response> {
  const res = await prior.res;
  const me = authenticate(req, d.store, d.now());
  if (me?.via === "session") {
    const next = next64 ? safeNext(Buffer.from(next64, "base64url").toString("utf8"), d.cfg.origin) : null;
    return new Response(null, { status: 302, headers: [["Location", landing(me.user, next)], ...clear.map((c): [string, string] => ["Set-Cookie", c])] });
  }
  if (txCookie && sha256Hex(txCookie) === prior.tx) return res.clone();
  return expired(req, d, 400, "bad_state", "This sign-in link was already used", clear, null);
}

async function exchange(req: Request, d: AuthDeps, p: { code: string; verifier: string; nonce: string; next64: string | undefined; iat: number | null }, clear: string[]): Promise<Response> {
  const provider = oidcProvider(d.cfg);
  let jwks = jwksByDeps.get(d);
  if (!jwks) jwksByDeps.set(d, (jwks = jwksCache(provider.jwksUri, d.fetch, d.now)));
  const next = p.next64 ? safeNext(Buffer.from(p.next64, "base64url").toString("utf8"), d.cfg.origin) : null;
  let id;
  try {
    id = await googleSignIn({ cfg: d.cfg, provider, jwks, fetch: d.fetch, code: p.code, verifier: p.verifier, nonce: p.nonce, nowMs: d.now() });
  } catch (e) {
    if (e instanceof OidcError && e.grant) {
      console.warn(`auth: google sign-in rejected: invalid_grant (${grantReason(e, p.iat === null ? null : d.now() - p.iat)})`);
      return expired(req, d, 400, "invalid_grant", "Google rejected the sign-in code; start sign-in again", clear, next);
    }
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
  return blocked(user, clear) ?? signIn(req, d, user, landing(user, next), clear);
}

export async function googleCallback(req: Request, d: AuthDeps): Promise<Response> {
  const url = new URL(req.url);
  const txCookie = readCookie(req, TX_COOKIE);
  const [state, verifier, nonce, next64, iat] = (txCookie ?? "").split(".");
  const code = url.searchParams.get("code");
  const urlState = url.searchParams.get("state");
  const clear = [clearCookie(TX_COOKIE)];
  const now = d.now();
  let used = usedByDeps.get(d);
  if (!used) usedByDeps.set(d, (used = new Map()));
  for (const [k, v] of used) if (now - v.at > USED_TTL_MS) used.delete(k); else break; // time-ordered: stop at the first live entry
  const prior = urlState ? used.get(urlState) : undefined;
  if (prior) return repeat(req, d, prior, txCookie, next64, clear);
  if (!state || !verifier || !nonce || !code || urlState !== state) {
    return badState(req, d, !state || !verifier || !nonce ? "no_cookie" : "state_differs", clear[0]!);
  }
  // Remembered before the exchange starts: a duplicate arriving meanwhile waits for this answer instead of sending the code again.
  const first = exchange(req, d, { code, verifier, nonce, next64, iat: iat ? Number(iat) : null }, clear);
  while (used.size >= USED_MAX) used.delete(used.keys().next().value!);
  used.set(state, { at: now, tx: sha256Hex(txCookie!), res: first });
  // A crash or a transient failure (5xx: Google unreachable) must not pin the state: the code may still be unused, so a retry may exchange again.
  const forget = () => { if (used.get(state)?.res === first) used.delete(state); };
  first.then((r) => { if (r.status >= 500) forget(); }, forget);
  return (await first).clone();
}
