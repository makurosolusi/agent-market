import type { AuthConfig } from "./auth.config.ts";
import type { GithubProfile } from "./auth.store.ts";
import { pkceChallenge } from "./auth.crypto.ts";

// Endpoints per GitHub OAuth docs; PKCE (S256 only) supported since 2025-07. No scope requested: public profile is enough.
const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
export const CALLBACK_PATH = "/auth/github/callback";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function authorizeUrl(cfg: AuthConfig, state: string, verifier: string): string {
  const q = new URLSearchParams({
    client_id: cfg.githubClientId,
    redirect_uri: cfg.origin + CALLBACK_PATH,
    state,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: "S256",
  });
  return `${AUTHORIZE_URL}?${q}`;
}

/** Exchanges the code and returns the GitHub profile; throws with the failing step on any error. */
export async function fetchGithubProfile(
  cfg: AuthConfig, f: Fetch, code: string, verifier: string,
): Promise<GithubProfile> {
  const tok = await f(TOKEN_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: cfg.githubClientId,
      client_secret: cfg.githubClientSecret,
      code,
      redirect_uri: cfg.origin + CALLBACK_PATH,
      code_verifier: verifier,
    }),
  });
  const t = (await tok.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!tok.ok || !t.access_token) throw new Error(`github token exchange failed: ${tok.status} ${t.error ?? "no token"}`);

  const res = await f(USER_URL, {
    headers: {
      Authorization: `Bearer ${t.access_token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "agent-market",
    },
  });
  if (!res.ok) throw new Error(`github /user failed: ${res.status}`);
  const u = (await res.json()) as { id?: number; login?: string; name?: string | null; avatar_url?: string | null };
  if (typeof u.id !== "number" || !u.login) throw new Error("github /user returned no id/login");
  return { githubId: u.id, handle: u.login, displayName: u.name || u.login, avatarUrl: u.avatar_url ?? null };
}
