// Persistence boundary for auth. INTEGRATION POINT: A1 (src/db/*) implements this
// interface over bun:sqlite (tables users, sessions, api_tokens); auth never touches SQL.

export type Scope = "publish" | "read-private";

export interface AuthUser {
  id: number;
  githubId: number;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  role: "user" | "moderator" | "admin";
  showHiresPublic: boolean;
  bannedAt: number | null;
}

export interface GithubProfile {
  githubId: number;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface TokenRecord {
  id: number;
  userId: number;
  name: string;
  scopes: Scope[];
  lastUsedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface AuthStore {
  /** Insert or update by github_id (handle refreshed on every login). */
  upsertUser(p: GithubProfile): AuthUser;
  getUser(id: number): AuthUser | null;
  updateUser(id: number, patch: { showHiresPublic?: boolean; displayName?: string }): AuthUser;
  /** Plan 5.2 DELETE /v1/me: anonymise reviews/comments, remove hires, tokens and sessions, unlist agents. */
  deleteAccount(id: number): void;

  createSession(s: { idHash: string; userId: number; expiresAt: number; createdAt: number }): void;
  getSession(idHash: string): { userId: number; expiresAt: number } | null;
  deleteSession(idHash: string): void;

  createToken(t: { userId: number; name: string; tokenHash: string; scopes: Scope[]; createdAt: number }): TokenRecord;
  findTokenByHash(tokenHash: string): TokenRecord | null;
  touchToken(id: number, at: number): void;
  listTokens(userId: number): TokenRecord[];
  /** Returns false when the token does not exist or belongs to another user. */
  revokeToken(userId: number, id: number, at: number): boolean;
}
