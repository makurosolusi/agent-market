// Persistence boundary for auth. INTEGRATION POINT: A1 (src/db/*) implements this
// interface over bun:sqlite (tables users, sessions, api_tokens); auth never touches SQL.

import type { Role } from "./roles.ts";

export type Scope = "publish" | "read-private";

export interface AuthUser {
  id: number;
  /** null for Google accounts. */
  githubId: number | null;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** Verified Google email (private); null for GitHub/local accounts. */
  email: string | null;
  role: Role;
  showHiresPublic: boolean;
  bannedAt: number | null;
  /** Why an admin banned the account, shown on the refusal page; optional so in-memory test stores may omit it. */
  banReason?: string | null;
  /** Deactivated accounts cannot sign in or use tokens; callers must treat them like banned. */
  deactivatedAt: number | null;
  /** True once the user has published a version: the handle can no longer change. */
  handleLocked: boolean;
  /** When the account was created (ISO); optional so in-memory test stores may omit it. */
  createdAt?: string;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  displayName?: string | null;
  /** Already proxied (/assets/avatars/<sha256>) or null. */
  avatarUrl?: string | null;
}

/** Thrown by deleteAccount (and the admin operations) when the target is the only active super_admin. */
export class LastSuperAdminError extends Error {
  constructor(userId: number) {
    super(`user ${userId} is the last active super_admin`);
  }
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
  /**
   * Google sign-in by `sub`: creates the account (handle from the email) or refreshes it, applies and consumes a
   * role invite for the email, and with `claimSuperAdmin` makes it super_admin and deletes SUPER_ADMIN_CLAIM atomically.
   * Banned/deactivated users are returned as they are; the caller refuses them.
   */
  upsertGoogleUser(p: GoogleProfile & { claimSuperAdmin?: boolean }): AuthUser;
  getUser(id: number): AuthUser | null;
  /** "locked" after the first published version; "taken"/"invalid" for a bad handle. */
  setHandle(id: number, handle: string): "ok" | "invalid" | "locked" | "taken";
  updateUser(id: number, patch: { showHiresPublic?: boolean; displayName?: string }): AuthUser;
  /** Plan 5.2 DELETE /v1/me: anonymise reviews/comments, remove hires, tokens and sessions, unlist agents. Throws LastSuperAdminError. */
  deleteAccount(id: number): void;

  createSession(s: { idHash: string; userId: number; expiresAt: number; createdAt: number }): void;
  getSession(idHash: string): { userId: number; expiresAt: number } | null;
  deleteSession(idHash: string): void;
  /** Sign out everywhere. */
  deleteSessionsForUser(userId: number): void;
  /** Hourly prune of expired rows; returns how many were removed. */
  deleteExpiredSessions(now: number): number;

  createToken(t: { userId: number; name: string; tokenHash: string; scopes: Scope[]; createdAt: number }): TokenRecord;
  findTokenByHash(tokenHash: string): TokenRecord | null;
  touchToken(id: number, at: number): void;
  listTokens(userId: number): TokenRecord[];
  /** Returns false when the token does not exist or belongs to another user. */
  revokeToken(userId: number, id: number, at: number): boolean;
}
