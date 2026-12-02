/**
 * /dev › Users and Team (super_admin only, plan accounts-roles §6):
 *   GET    /v1/dev/users?q=&role=&status=&cursor=&limit=   search handle/name/email, 50 per page
 *   POST   /v1/dev/users/{id}/{action}                     ban {reason} · unban · deactivate · reactivate · delete · role {role} · signout
 *   GET    /v1/dev/users/{id}/audit                        that user's rows from moderation_log, newest first
 *   GET    /v1/dev/team · POST /v1/dev/team {email, role}  pending invites · add an admin/super_admin by email
 *   DELETE /v1/dev/team/{email}                            withdraw an invite
 * Every change writes one moderation_log row; the db layer enforces the last-super_admin guard.
 */
import type { Database } from "bun:sqlite";
import { ROLES, type Role } from "../auth/roles.ts";
import {
  addTeamMember, banUser, deactivateUser, deleteRoleInvite, deleteUser, listRoleInvites, listUsers, logModeration, reactivateUser,
  setUserRole, unbanUser, type AdminResult, type User, type UserStatus,
} from "../db/index.ts";
import { clampLimit, decodeCursor, toPage } from "../db/db.page.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { requireStaff, type StaffDeps } from "../admin/admin.guard.ts";

export const USERS_PAGE = 50;
const REASON_MAX = 500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES: readonly UserStatus[] = ["active", "banned", "deactivated"];
const ROUTE = /^\/v1\/dev\/(users|team)(?:\/([^/]+)(?:\/([a-z]+))?)?$/;

/** What the Users table shows; email is visible to super_admins only (this whole API is super_admin-only). */
const view = (u: User) => ({
  id: u.id, handle: u.handle, displayName: u.displayName, email: u.email, role: u.role,
  status: u.bannedAt ? "banned" : u.deactivatedAt ? "deactivated" : "active",
  banReason: u.banReason, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt,
});

const STATUS_OF: Record<string, [number, string]> = {
  not_found: [404, "No such user"],
  forbidden: [403, "Not allowed on this account"],
  last_super_admin: [409, "This is the only active super admin; promote someone else first"],
};
const answer = (r: AdminResult): Response => {
  if (r.ok) return new Response(null, { status: 204 });
  const [status, message] = STATUS_OF[r.code]!;
  return fail(status, r.code, message);
};

function audit(db: Database, userId: number, cursor: string | null) {
  const limit = clampLimit(USERS_PAGE);
  const c = decodeCursor(cursor, 1);
  const rows = db.query(
    `SELECT id, actor_id AS actorId, action, target_kind AS targetKind, target_id AS targetId, reason, created_at AS createdAt
     FROM moderation_log WHERE target_kind = 'user' AND target_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
  ).all(userId, c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, limit + 1) as { id: number }[];
  return toPage(rows, limit, (r) => [r.id]);
}

async function reasonOf(req: Request, required: boolean): Promise<string | null | Response> {
  const b = await readBody(req);
  if (b instanceof Response) return required ? b : null; // optional reason: an empty body is fine
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (reason.length > REASON_MAX || (required && !reason)) return fail(400, "bad_field", `reason: ${required ? 1 : 0}-${REASON_MAX} characters`, { field: "reason" });
  return reason || null;
}

async function userAction(req: Request, d: StaffDeps, actor: { id: number; role: Role }, id: number, action: string): Promise<Response> {
  switch (action) {
    case "ban": {
      const r = await reasonOf(req, true);
      return r instanceof Response ? r : answer(banUser(d.db, actor, id, r!));
    }
    case "unban": case "deactivate": case "delete": {
      const r = await reasonOf(req, false);
      if (r instanceof Response) return r;
      return answer((action === "unban" ? unbanUser : action === "deactivate" ? deactivateUser : deleteUser)(d.db, actor, id, r));
    }
    case "reactivate": return answer(reactivateUser(d.db, actor, id));
    case "role": {
      const b = await readBody(req);
      if (b instanceof Response) return b;
      if (!(ROLES as readonly unknown[]).includes(b.role)) return fail(400, "bad_field", `role: ${ROLES.join(", ")}`, { field: "role" });
      return answer(setUserRole(d.db, actor, id, b.role as Role));
    }
    case "signout": {
      if (!d.db.query("SELECT 1 FROM users WHERE id = ?").get(id)) return answer({ ok: false, code: "not_found" });
      d.store.deleteSessionsForUser(id);
      logModeration(d.db, { actorId: actor.id, action: "user.signout", targetKind: "user", targetId: id });
      return answer({ ok: true });
    }
  }
  return fail(404, "not_found", "Unknown action");
}

export async function handleDevUsers(req: Request, d: StaffDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const m = ROUTE.exec(url.pathname);
  if (!m) return null;
  const [, what, arg, action] = m;
  const p = requireStaff(req, d, "super_admin");
  if (p instanceof Response) return p;
  const sp = url.searchParams;

  if (what === "team") {
    if (action) return null;
    if (!arg && req.method === "GET") return Response.json({ items: listRoleInvites(d.db) });
    if (arg && req.method === "DELETE") {
      const email = decodeURIComponent(arg);
      return deleteRoleInvite(d.db, email) ? new Response(null, { status: 204 }) : fail(404, "not_found", "No such invite");
    }
    if (arg || req.method !== "POST") return fail(405, "method_not_allowed", "Method not allowed");
    const b = await readBody(req);
    if (b instanceof Response) return b;
    if (typeof b.email !== "string" || !EMAIL.test(b.email.trim()) || b.email.length > 254) return fail(400, "bad_field", "A valid email is required", { field: "email" });
    if (b.role !== "admin" && b.role !== "super_admin") return fail(400, "bad_field", "role: admin or super_admin", { field: "role" });
    const r = addTeamMember(d.db, p.user, b.email, b.role);
    return r.ok ? Response.json({ how: r.how }, { status: 201 }) : answer(r);
  }

  if (!arg) {
    if (req.method !== "GET") return fail(405, "method_not_allowed", "Method not allowed");
    const role = sp.get("role") || undefined;
    const status = sp.get("status") || undefined;
    if (role && !(ROLES as readonly string[]).includes(role)) return fail(400, "bad_param", "Unknown role", { field: "role" });
    if (status && !(STATUSES as readonly string[]).includes(status)) return fail(400, "bad_param", "Unknown status", { field: "status" });
    const page = listUsers(d.db, { q: sp.get("q") ?? undefined, role: role as Role | undefined, status: status as UserStatus | undefined, cursor: sp.get("cursor"), limit: Number(sp.get("limit") ?? USERS_PAGE) });
    return Response.json({ items: page.items.map(view), nextCursor: page.nextCursor });
  }
  const id = Number(arg);
  if (!Number.isSafeInteger(id) || id <= 0) return fail(404, "not_found", "No such user");
  if (action === "audit") return req.method === "GET" ? Response.json(audit(d.db, id, sp.get("cursor"))) : fail(405, "method_not_allowed", "Method not allowed");
  if (!action || req.method !== "POST") return fail(405, "method_not_allowed", "Method not allowed");
  return userAction(req, d, p.user, id, action);
}
