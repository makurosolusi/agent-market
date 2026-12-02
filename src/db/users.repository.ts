import type { Database } from "bun:sqlite";
import type { Role } from "../auth/roles.ts";
import { nowIso } from "./db.open.ts";

export type { Role } from "../auth/roles.ts";

export interface User {
  id: number;
  githubId: number | null;
  googleSub: string | null;
  /** Verified Google email, lower-case; private. */
  email: string | null;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: Role;
  verifiedAt: string | null;
  bannedAt: string | null;
  banReason: string | null;
  deactivatedAt: string | null;
  handleLockedAt: string | null;
  lastLoginAt: string | null;
  showHiresPublic: boolean;
  createdAt: string;
}

interface UserRow {
  id: number; github_id: number | null; google_sub: string | null; email: string | null; handle: string; display_name: string | null;
  avatar_url: string | null; role: Role; verified_at: string | null; banned_at: string | null; ban_reason: string | null;
  deactivated_at: string | null; handle_locked_at: string | null; last_login_at: string | null; show_hires_public: number; created_at: string;
}

export const toUser = (r: UserRow): User => ({
  id: r.id, githubId: r.github_id, googleSub: r.google_sub, email: r.email, handle: r.handle, displayName: r.display_name,
  avatarUrl: r.avatar_url, role: r.role, verifiedAt: r.verified_at, bannedAt: r.banned_at, banReason: r.ban_reason,
  deactivatedAt: r.deactivated_at, handleLockedAt: r.handle_locked_at, lastLoginAt: r.last_login_at,
  showHiresPublic: r.show_hires_public === 1, createdAt: r.created_at,
});

const one = (db: Database, where: string, v: string | number): User | null => {
  const r = db.query(`SELECT * FROM users WHERE ${where}`).get(v) as UserRow | null;
  return r ? toUser(r) : null;
};

export const getUserById = (db: Database, id: number) => one(db, "id = ?", id);
export const getUserByHandle = (db: Database, handle: string) => one(db, "handle = ?", handle);

/** Create the user on first login; afterwards refresh handle/name/avatar (GitHub id is the identity). */
export function upsertGithubUser(db: Database, p: { githubId: number; handle: string; displayName?: string | null; avatarUrl?: string | null }): User {
  db.query(
    `INSERT INTO users (github_id, handle, display_name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(github_id) DO UPDATE SET handle = excluded.handle, display_name = excluded.display_name, avatar_url = excluded.avatar_url`,
  ).run(p.githubId, p.handle, p.displayName ?? null, p.avatarUrl ?? null, nowIso());
  return one(db, "github_id = ?", p.githubId)!;
}

/** Handles are part of public author/slug ids: 1-39 chars of a-z 0-9 and inner dashes (the GitHub rule). */
export const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;

/** Slugify an email local part into a free handle: "Jo.Doe+x@" -> "jo-doe-x", then "-2", "-3"... while taken. */
export function freeHandle(db: Database, email: string): string {
  const base = (email.split("@")[0] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/, "");
  const stem = base.length >= 2 ? base : "user";
  for (let n = 1; ; n++) {
    const h = n === 1 ? stem : `${stem}-${n}`;
    if (!getUserByHandle(db, h)) return h;
  }
}

export interface GoogleProfile { sub: string; email: string; displayName?: string | null; avatarUrl?: string | null }

/**
 * Sign-in by Google `sub` (the stable id; email can change). Creates the account on first sight (handle from the
 * email), otherwise refreshes email/name/avatar and last_login_at. A pending role invite for the email is applied
 * and consumed; `claimSuperAdmin` (the caller verified the wizard claim) makes the user super_admin and deletes
 * the SUPER_ADMIN_CLAIM setting in the same transaction so it works exactly once. Banned/deactivated users are
 * returned unchanged in status: the caller refuses them.
 */
export function upsertGoogleUser(db: Database, p: GoogleProfile & { claimSuperAdmin?: boolean }): User {
  return db.transaction(() => {
    const email = p.email.toLowerCase();
    const now = nowIso();
    const found = one(db, "google_sub = ?", p.sub);
    let id: number;
    if (found) {
      id = found.id;
      db.query("UPDATE users SET email = ?, display_name = COALESCE(?, display_name), avatar_url = COALESCE(?, avatar_url), last_login_at = ? WHERE id = ?")
        .run(email, p.displayName ?? null, p.avatarUrl ?? null, now, id);
    } else {
      id = Number(db.query("INSERT INTO users (google_sub, email, handle, display_name, avatar_url, last_login_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(p.sub, email, freeHandle(db, email), p.displayName ?? null, p.avatarUrl ?? null, now, now).lastInsertRowid);
    }
    const invite = db.query("SELECT role FROM role_invites WHERE email = ?").get(email) as { role: Role } | null;
    if (invite) {
      db.query("UPDATE users SET role = ? WHERE id = ?").run(invite.role, id);
      db.query("DELETE FROM role_invites WHERE email = ?").run(email);
    }
    if (p.claimSuperAdmin) {
      db.query("UPDATE users SET role = 'super_admin' WHERE id = ?").run(id);
      db.query("DELETE FROM settings WHERE key = 'SUPER_ADMIN_CLAIM'").run();
    }
    return getUserById(db, id)!;
  })();
}

export type HandleResult = "ok" | "invalid" | "locked" | "taken";

/** Change a handle; refused once the user has published a version (handle_locked_at). */
export function setHandle(db: Database, userId: number, handle: string): HandleResult {
  if (!HANDLE_PATTERN.test(handle)) return "invalid";
  const u = getUserById(db, userId);
  if (!u) throw new Error(`setHandle: user ${userId} not found`);
  if (u.handleLockedAt) return "locked";
  const other = getUserByHandle(db, handle);
  if (other && other.id !== userId) return "taken";
  db.query("UPDATE users SET handle = ? WHERE id = ?").run(handle, userId);
  return "ok";
}

/** Active = not banned, not deactivated. */
export const countActiveSuperAdmins = (db: Database): number =>
  (db.query("SELECT count(*) AS n FROM users WHERE role = 'super_admin' AND banned_at IS NULL AND deactivated_at IS NULL").get() as { n: number }).n;

/** Offset keeping local accounts' placeholder github_id (negative, unique) clear of tombstones (-id) and the local admin (-1). */
const LOCAL_GITHUB_ID_BASE = 1_000_000_000;

/** Creates a password account (role user); `hash` comes from Bun.password.hash. Throws when the handle is taken. */
export function createLocalUser(db: Database, handle: string, hash: string): User {
  db.query(
    `INSERT INTO users (github_id, handle, display_name, created_at)
     VALUES (-(? + (SELECT COALESCE(MAX(id), 0) + 1 FROM users)), ?, ?, ?)`,
  ).run(LOCAL_GITHUB_ID_BASE, handle, handle, nowIso());
  const u = getUserByHandle(db, handle)!;
  db.query("INSERT INTO local_passwords (user_id, hash) VALUES (?, ?)").run(u.id, hash);
  return u;
}

/** The stored password hash of a local account, or null (GitHub users have none). */
export const getPasswordHash = (db: Database, id: number): string | null =>
  (db.query("SELECT hash FROM local_passwords WHERE user_id = ?").get(id) as { hash: string } | null)?.hash ?? null;

/** D12: toggle whether this user's hires are listed publicly (default off). */
export function setShowHiresPublic(db: Database, userId: number, show: boolean): void {
  db.query("UPDATE users SET show_hires_public = ? WHERE id = ?").run(show ? 1 : 0, userId);
}

export function setRole(db: Database, userId: number, role: Role): void {
  db.query("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
}

export function setBanned(db: Database, userId: number, banned: boolean): void {
  db.query("UPDATE users SET banned_at = ?, ban_reason = NULL WHERE id = ?").run(banned ? nowIso() : null, userId);
}

export function setVerified(db: Database, userId: number, verified: boolean): void {
  db.query("UPDATE users SET verified_at = ? WHERE id = ?").run(verified ? nowIso() : null, userId);
}
