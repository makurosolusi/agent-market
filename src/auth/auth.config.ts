export interface AuthConfig {
  origin: string; // public origin, no trailing slash; also the only accepted Origin
  /** Empty when GitHub sign-in is not configured (the GitHub routes then answer 503). */
  githubClientId: string;
  githubClientSecret: string;
  /** GITHUB_LOGIN=on: the /auth/github/* routes exist. Off (the default) they answer 404. */
  githubLogin?: boolean;
  sessionTtlMs: number;
}

const SESSION_TTL_DAYS = 30;
const DAY_MS = 86_400_000;

/** Reads auth settings (env or the settings store); throws when PUBLIC_ORIGIN is missing. GitHub OAuth is optional. */
export function loadAuthConfig(env: Record<string, string | undefined> = Bun.env): AuthConfig {
  const need = (k: string): string => {
    const v = env[k];
    if (!v) throw new Error(`auth config: missing env ${k}`);
    return v;
  };
  return {
    origin: need("PUBLIC_ORIGIN").replace(/\/+$/, ""),
    githubClientId: env.GITHUB_CLIENT_ID ?? "",
    githubClientSecret: env.GITHUB_CLIENT_SECRET ?? "",
    githubLogin: env.GITHUB_LOGIN === "on",
    sessionTtlMs: SESSION_TTL_DAYS * DAY_MS,
  };
}
