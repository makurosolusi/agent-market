export interface AuthConfig {
  origin: string; // public origin, no trailing slash; also the only accepted Origin
  githubClientId: string;
  githubClientSecret: string;
  sessionTtlMs: number;
}

const SESSION_TTL_DAYS = 30;
const DAY_MS = 86_400_000;

/** Reads auth settings from env; throws naming the missing variable. */
export function loadAuthConfig(env: Record<string, string | undefined> = Bun.env): AuthConfig {
  const need = (k: string): string => {
    const v = env[k];
    if (!v) throw new Error(`auth config: missing env ${k}`);
    return v;
  };
  return {
    origin: need("PUBLIC_ORIGIN").replace(/\/+$/, ""),
    githubClientId: need("GITHUB_CLIENT_ID"),
    githubClientSecret: need("GITHUB_CLIENT_SECRET"),
    sessionTtlMs: SESSION_TTL_DAYS * DAY_MS,
  };
}
