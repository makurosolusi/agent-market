/** Google sign-in: OIDC authorization code flow with PKCE (S256), nonce and a verified RS256 id_token (plan accounts-roles §2). */
import type { AuthConfig } from "./auth.config.ts";
import { pkceChallenge } from "./auth.crypto.ts";
import type { Fetch } from "./github.oauth.ts";
import { verifyRs256, type JwksCache } from "./jwks.cache.ts";

/** Redirect URI path registered at Google and sent in authorize + token requests (the Auth.js convention, so one Google client can serve several apps). */
export const GOOGLE_CALLBACK_PATH = "/api/auth/callback/google";
/** Older path, still served as the callback for sign-ins in flight; Google must have GOOGLE_CALLBACK_PATH registered. */
export const LEGACY_GOOGLE_CALLBACK_PATH = "/auth/google/callback";
/** True for paths handled by handleAuth (the /auth/* routes plus the Google callback). */
export const isAuthPath = (path: string): boolean => path.startsWith("/auth/") || path === GOOGLE_CALLBACK_PATH;
const LEEWAY_SEC = 60;

export interface OidcProvider {
  /** Accepted `iss` values. */
  issuers: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

// From https://accounts.google.com/.well-known/openid-configuration (checked 2026-12-02).
const GOOGLE: OidcProvider = {
  issuers: ["https://accounts.google.com", "accounts.google.com"],
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
};

/** Google, or the local stub provider (test/stub.oidc.ts) when OIDC_ISSUER_OVERRIDE is set (never in production). */
export const oidcProvider = (cfg: AuthConfig): OidcProvider => {
  const o = cfg.oidcIssuerOverride;
  return o ? { issuers: [o], authorizationEndpoint: `${o}/authorize`, tokenEndpoint: `${o}/token`, jwksUri: `${o}/jwks` } : GOOGLE;
};

export interface GoogleIdentity { sub: string; email: string; name: string | null; picture: string | null }

/** `code` is the error code the callback answers with. */
export class OidcError extends Error {
  /** `grant` is set when the token endpoint answered invalid_grant (code rejected); `detail` is Google's error_description, if any. */
  constructor(readonly code: "token_exchange" | "bad_id_token" | "email_unverified", message: string, readonly grant = false, readonly detail = "") {
    super(message);
  }
}

export function googleAuthorizeUrl(cfg: AuthConfig, p: OidcProvider, t: { state: string; nonce: string; verifier: string }): string {
  const q = new URLSearchParams({
    client_id: cfg.googleClientId ?? "",
    redirect_uri: cfg.origin + GOOGLE_CALLBACK_PATH,
    response_type: "code",
    scope: "openid email profile",
    state: t.state,
    nonce: t.nonce,
    code_challenge: pkceChallenge(t.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${p.authorizationEndpoint}?${q}`;
}

const b64json = (s: string): Record<string, unknown> => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

/** Checks signature, iss, aud, exp, nonce and email_verified; returns the identity claims. */
export async function verifyIdToken(
  jwt: string, x: { cfg: AuthConfig; provider: OidcProvider; jwks: JwksCache; nonce: string; nowMs: number },
): Promise<GoogleIdentity> {
  const bad = (why: string) => new OidcError("bad_id_token", `id_token rejected: ${why}`);
  const parts = jwt.split(".");
  if (parts.length !== 3) throw bad("not a JWS");
  let header: Record<string, unknown>, c: Record<string, unknown>;
  try {
    header = b64json(parts[0]!);
    c = b64json(parts[1]!);
  } catch {
    throw bad("undecodable header or payload");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw bad(`alg ${String(header.alg)}`);
  const key = await x.jwks.key(header.kid);
  if (!key) throw bad(`unknown kid ${header.kid}`);
  if (!(await verifyRs256(key, `${parts[0]}.${parts[1]}`, new Uint8Array(Buffer.from(parts[2]!, "base64url"))))) throw bad("signature");
  if (!x.provider.issuers.includes(String(c.iss))) throw bad(`iss ${String(c.iss)}`);
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!x.cfg.googleClientId || !aud.includes(x.cfg.googleClientId)) throw bad("aud");
  if (typeof c.exp !== "number" || c.exp + LEEWAY_SEC <= x.nowMs / 1000) throw bad("expired");
  if (c.nonce !== x.nonce) throw bad("nonce");
  if (typeof c.sub !== "string" || !c.sub || typeof c.email !== "string") throw bad("no sub/email");
  if (c.email_verified !== true) throw new OidcError("email_unverified", "Google account email is not verified");
  return { sub: c.sub, email: c.email, name: typeof c.name === "string" ? c.name : null, picture: typeof c.picture === "string" ? c.picture : null };
}

/** Exchanges the code (client secret + PKCE verifier) and verifies the returned id_token. Google tokens are not kept. */
export async function googleSignIn(
  x: { cfg: AuthConfig; provider: OidcProvider; jwks: JwksCache; fetch: Fetch; code: string; verifier: string; nonce: string; nowMs: number },
): Promise<GoogleIdentity> {
  const res = await x.fetch(x.provider.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      code: x.code, client_id: x.cfg.googleClientId ?? "", client_secret: x.cfg.googleClientSecret ?? "",
      redirect_uri: x.cfg.origin + GOOGLE_CALLBACK_PATH, grant_type: "authorization_code", code_verifier: x.verifier,
    }),
  });
  const t = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !t.id_token) {
    throw new OidcError("token_exchange", `google token exchange failed: ${res.status} ${t.error ?? "no id_token"}`, t.error === "invalid_grant", t.error_description ?? "");
  }
  return verifyIdToken(t.id_token, x);
}
