import type { Database } from "bun:sqlite";
import { nowIso } from "./db.open.ts";

export type Role = "user" | "moderator" | "admin";
export interface User {
  id: number;
  githubId: number;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: Role;
  verifiedAt: string | null;
  bannedAt: string | null;
  showHiresPublic: boolean;
  createdAt: string;
}

interface UserRow {
  id: number; github_id: number; handle: string; display_name: string | null; avatar_url: string | null;
  role: Role; verified_at: string | null; banned_at: string | null; show_hires_public: number; created_at: string;
}

export const toUser = (r: UserRow): User => ({
  id: r.id, githubId: r.github_id, handle: r.handle, displayName: r.display_name, avatarUrl: r.avatar_url,
  role: r.role, verifiedAt: r.verified_at, bannedAt: r.banned_at, showHiresPublic: r.show_hires_public === 1,
  createdAt: r.created_at,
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

/** D12: toggle whether this user's hires are listed publicly (default off). */
export function setShowHiresPublic(db: Database, userId: number, show: boolean): void {
  db.query("UPDATE users SET show_hires_public = ? WHERE id = ?").run(show ? 1 : 0, userId);
}

export function setRole(db: Database, userId: number, role: Role): void {
  db.query("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
}

export function setBanned(db: Database, userId: number, banned: boolean): void {
  db.query("UPDATE users SET banned_at = ? WHERE id = ?").run(banned ? nowIso() : null, userId);
}

export function setVerified(db: Database, userId: number, verified: boolean): void {
  db.query("UPDATE users SET verified_at = ? WHERE id = ?").run(verified ? nowIso() : null, userId);
}
