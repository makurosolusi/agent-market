import type { Database } from "bun:sqlite";
import { LastSuperAdminError } from "../auth/auth.store.ts";
import { isSuperAdmin, type Role } from "../auth/roles.ts";
import { nowIso } from "./db.open.ts";
import { clampLimit } from "./db.page.ts";
import { sqliteAuthStore } from "./auth.repository.ts";
import { logModeration } from "./moderation.repository.ts";
import { setAgentStatus } from "./agents.repository.ts";
import { setPackStatus } from "./packs.repository.ts";
import { countActiveSuperAdmins, getUserById, toUser, type User } from "./users.repository.ts";

/** Result of a privileged account action. `forbidden` = an admin acting on a super_admin, or on themselves where banned. */
export type AdminResult = { ok: true } | { ok: false; code: "not_found" | "forbidden" | "last_super_admin" };

export type AccountAction = "set_role" | "ban" | "unban" | "deactivate" | "reactivate" | "delete";

const isActive = (u: User): boolean => !u.bannedAt && !u.deactivatedAt;
const ok: AdminResult = { ok: true };

/** Sessions and API tokens of a user stop working at once. */
function revokeAccess(db: Database, userId: number): void {
  db.query("DELETE FROM sessions WHERE user_id = ?").run(userId);
  db.query("UPDATE api_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(nowIso(), userId);
}

/**
 * Runs one account action in a single immediate transaction: loads the target, applies the rules, runs `apply`,
 * revokes access, and writes one audit row (moderation_log, target_kind "user"). Rules: admins cannot act on
 * super_admins; nobody may remove the last active super_admin (demote, ban, deactivate, delete).
 */
function act(db: Database, actor: { id: number; role: Role }, targetId: number, action: AccountAction, reason: string | null,
  removesPower: (t: User) => boolean, apply: (t: User) => void, revoke = true): AdminResult {
  try {
    return db.transaction((): AdminResult => {
      const t = getUserById(db, targetId);
      if (!t) return { ok: false, code: "not_found" };
      if (t.role === "super_admin" && !isSuperAdmin(actor)) return { ok: false, code: "forbidden" };
      if (t.role === "super_admin" && isActive(t) && removesPower(t) && countActiveSuperAdmins(db) <= 1) return { ok: false, code: "last_super_admin" };
      apply(t);
      if (revoke) revokeAccess(db, targetId);
      logModeration(db, { actorId: actor.id, action: `user.${action}`, targetKind: "user", targetId, reason });
      return ok;
    }).immediate();
  } catch (e) {
    if (e instanceof LastSuperAdminError) return { ok: false, code: "last_super_admin" };
    throw e;
  }
}

/** Only super_admins change roles (route layer checks too; this is the backstop). Revokes the target's sessions and tokens. */
export function setUserRole(db: Database, actor: { id: number; role: Role }, targetId: number, role: Role): AdminResult {
  if (!isSuperAdmin(actor)) return { ok: false, code: "forbidden" };
  return act(db, actor, targetId, "set_role", role, () => role !== "super_admin",
    (t) => void db.query("UPDATE users SET role = ? WHERE id = ?").run(role, t.id));
}

/** Ban: sign-in blocked (by google_sub), sessions/tokens revoked, agents and packs unlisted, reviews and comments hidden. */
export function banUser(db: Database, actor: { id: number; role: Role }, targetId: number, reason: string): AdminResult {
  return act(db, actor, targetId, "ban", reason, () => true, (t) => {
    db.query("UPDATE users SET banned_at = ?, ban_reason = ? WHERE id = ?").run(nowIso(), reason, t.id);
    for (const a of db.query("SELECT id FROM agents WHERE author_id = ? AND status IN ('listed','review')").all(t.id) as { id: number }[]) setAgentStatus(db, a.id, "unlisted");
    // Packs too; logged as the admin's change so the author cannot relist them.
    for (const p of db.query("SELECT id FROM packs WHERE author_id = ? AND status = 'listed'").all(t.id) as { id: number }[]) {
      setPackStatus(db, p.id, "unlisted");
      logModeration(db, { actorId: actor.id, action: "pack.unlisted", targetKind: "pack", targetId: p.id, reason: "author banned" });
    }
    db.query("UPDATE reviews SET hidden_at = COALESCE(hidden_at, ?) WHERE user_id = ?").run(nowIso(), t.id);
    db.query("UPDATE comments SET hidden_at = COALESCE(hidden_at, ?) WHERE user_id = ?").run(nowIso(), t.id);
    // hidden reviews leave the rating
    db.query(
      `UPDATE agents SET rating_count = (SELECT count(*) FROM reviews WHERE agent_id = agents.id AND hidden_at IS NULL),
         rating_avg = COALESCE((SELECT avg(rating) FROM reviews WHERE agent_id = agents.id AND hidden_at IS NULL), 0)
       WHERE id IN (SELECT agent_id FROM reviews WHERE user_id = ?)`,
    ).run(t.id);
  });
}

/** Unban restores sign-in only; unlisted agents and hidden content stay for a moderator to restore. */
export const unbanUser = (db: Database, actor: { id: number; role: Role }, targetId: number, reason: string | null = null): AdminResult =>
  act(db, actor, targetId, "unban", reason, () => false, (t) => void db.query("UPDATE users SET banned_at = NULL, ban_reason = NULL WHERE id = ?").run(t.id), false);

/** Deactivate: sign-in blocked, sessions/tokens revoked, content stays. */
export const deactivateUser = (db: Database, actor: { id: number; role: Role }, targetId: number, reason: string | null = null): AdminResult =>
  act(db, actor, targetId, "deactivate", reason, () => true, (t) => void db.query("UPDATE users SET deactivated_at = ? WHERE id = ?").run(nowIso(), t.id));

export const reactivateUser = (db: Database, actor: { id: number; role: Role }, targetId: number): AdminResult =>
  act(db, actor, targetId, "reactivate", null, () => false, (t) => void db.query("UPDATE users SET deactivated_at = NULL WHERE id = ?").run(t.id), false);

/** Delete = the anonymising deleteAccount (tombstone row, content kept as "deleted user"). */
export const deleteUser = (db: Database, actor: { id: number; role: Role }, targetId: number, reason: string | null = null): AdminResult =>
  act(db, actor, targetId, "delete", reason, () => true, (t) => sqliteAuthStore(db).deleteAccount(t.id), false);

/**
 * Team add by email (Settings > Team, super_admin only): an existing account gets the role now,
 * otherwise a role_invites row waits for the first verified Google sign-in with that email.
 */
export function addTeamMember(db: Database, actor: { id: number; role: Role }, email: string, role: "admin" | "super_admin"): AdminResult & { how?: "promoted" | "invited" } {
  if (!isSuperAdmin(actor)) return { ok: false, code: "forbidden" };
  const e = email.trim().toLowerCase();
  const u = db.query("SELECT id FROM users WHERE email = ?").get(e) as { id: number } | null;
  if (u) return { ...setUserRole(db, actor, u.id, role), how: "promoted" };
  db.transaction(() => {
    db.query("INSERT INTO role_invites (email, role, invited_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role, invited_by = excluded.invited_by")
      .run(e, role, actor.id, nowIso());
    logModeration(db, { actorId: actor.id, action: "user.invite", targetKind: "user", targetId: 0, reason: `${role}` });
  })();
  return { ok: true, how: "invited" };
}

export interface RoleInvite { email: string; role: "admin" | "super_admin"; invitedBy: number | null; invitedByHandle: string | null; createdAt: string }

export const listRoleInvites = (db: Database): RoleInvite[] =>
  db.query(`SELECT i.email, i.role, i.invited_by AS invitedBy, u.handle AS invitedByHandle, i.created_at AS createdAt
    FROM role_invites i LEFT JOIN users u ON u.id = i.invited_by ORDER BY i.created_at`).all() as RoleInvite[];

export const deleteRoleInvite = (db: Database, email: string): boolean =>
  db.query("DELETE FROM role_invites WHERE email = ?").run(email.trim().toLowerCase()).changes === 1;

export type UserStatus = "active" | "banned" | "deactivated";
export const USER_SORTS = ["-joined", "joined", "handle", "-handle", "-last", "last", "-bots", "bots"] as const;
export type UserSort = (typeof USER_SORTS)[number];
export type ListedUser = User & { bots: number };
export interface UserList {
  items: ListedUser[];
  total: number;
  /** Counts per role (search + status filter applied) and per status (search + role filter applied). */
  facets: { role: Record<Role, number>; status: Record<UserStatus, number> };
}

const STATUS_SQL = "CASE WHEN banned_at IS NOT NULL THEN 'banned' WHEN deactivated_at IS NOT NULL THEN 'deactivated' ELSE 'active' END";
const BOTS_SQL = "(SELECT count(*) FROM agents a WHERE a.author_id = users.id AND a.status <> 'removed')";
const ORDER: Record<UserSort, string> = {
  "-joined": "created_at DESC, id DESC", joined: "created_at, id", handle: "handle, id", "-handle": "handle DESC, id DESC",
  "-last": "last_login_at IS NULL, last_login_at DESC, id DESC", last: "last_login_at IS NULL, last_login_at, id", "-bots": "bots DESC, id DESC", bots: "bots, id",
};

/** /dev Users: search handle/name/email (substring), filter by role and status, sort, offset pages with a total and facet counts. */
export function listUsers(db: Database, o: { q?: string; role?: Role; status?: UserStatus; sort?: UserSort; page?: number; limit?: number } = {}): UserList {
  const limit = clampLimit(o.limit);
  const page = Math.max(1, Math.floor(o.page ?? 1) || 1);
  const where = (skip?: "role" | "status") => {
    const w = ["1"];
    const args: string[] = [];
    if (o.q?.trim()) {
      const like = `%${o.q.trim().replace(/[\\%_]/g, "\\$&")}%`;
      w.push("(handle LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')");
      args.push(like, like, like);
    }
    if (o.role && skip !== "role") { w.push("role = ?"); args.push(o.role); }
    if (o.status && skip !== "status") { w.push(`${STATUS_SQL} = ?`); args.push(o.status); }
    return [w.join(" AND "), args] as const;
  };
  const count = (by: string, skip: "role" | "status") => {
    const [w, args] = where(skip);
    return Object.fromEntries((db.query(`SELECT ${by} AS k, count(*) AS n FROM users WHERE ${w} GROUP BY k`).all(...args) as { k: string; n: number }[]).map((r) => [r.k, r.n]));
  };
  const [w, args] = where();
  const rows = db.query(`SELECT *, ${BOTS_SQL} AS bots FROM users WHERE ${w} ORDER BY ${ORDER[o.sort ?? "-joined"]} LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit) as (Parameters<typeof toUser>[0] & { bots: number })[];
  const total = (db.query(`SELECT count(*) AS n FROM users WHERE ${w}`).get(...args) as { n: number }).n;
  const role = count("role", "role");
  const status = count(STATUS_SQL, "status");
  return {
    items: rows.map((r) => ({ ...toUser(r), bots: r.bots })),
    total,
    facets: {
      role: { user: role.user ?? 0, admin: role.admin ?? 0, super_admin: role.super_admin ?? 0 },
      status: { active: status.active ?? 0, banned: status.banned ?? 0, deactivated: status.deactivated ?? 0 },
    },
  };
}

/** One user for the /dev detail sheet: live sessions and their bots. */
export function userDetail(db: Database, id: number, nowIsoStr: string): { user: User; sessions: number; bots: { id: string; title: string; status: string }[] } | null {
  const user = getUserById(db, id);
  if (!user) return null;
  const sessions = (db.query("SELECT count(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?").get(id, nowIsoStr) as { n: number }).n;
  const bots = db.query("SELECT ? || '/' || slug AS id, title, status FROM agents WHERE author_id = ? AND status <> 'removed' ORDER BY id DESC")
    .all(user.handle, id) as { id: string; title: string; status: string }[];
  return { user, sessions, bots };
}
