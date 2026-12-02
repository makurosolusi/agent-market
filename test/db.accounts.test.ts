import { expect, test } from "bun:test";
import {
  addTeamMember, banUser, createLocalUser, deactivateUser, deleteUser, getUserByHandle, getUserById, listModerationLog, listRoleInvites,
  listUsers, reactivateUser, setUserRole, sqliteAuthStore, unbanUser, upsertGoogleUser, setHandle, upsertReview, addComment, getAgentById, type User,
} from "../src/db/index.ts";
import { LastSuperAdminError } from "../src/auth/auth.store.ts";
import { agent, freshDb, publishListed, user, version } from "./db.fixture.ts";
import { publishVersion } from "../src/db/index.ts";

const google = (db: ReturnType<typeof freshDb>, sub: string, email: string, claim = false): User => upsertGoogleUser(db, { sub, email, claimSuperAdmin: claim });
const actor = (u: User) => ({ id: u.id, role: u.role });

function team() {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value) VALUES ('SUPER_ADMIN_CLAIM', 'h')");
  const root = google(db, "g1", "Root@Example.com", true);
  const admin = google(db, "g2", "admin@example.com");
  db.run("UPDATE users SET role = 'admin' WHERE id = ?", [admin.id]);
  const pat = google(db, "g3", "pat@example.com");
  return { db, root: getUserById(db, root.id)!, admin: getUserById(db, admin.id)!, pat };
}

test("google sign-in: handle from email, unique suffix, refresh by sub, claim works once", () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value) VALUES ('SUPER_ADMIN_CLAIM', 'h')");
  const a = google(db, "g1", "Jo.Doe+x@example.com", true);
  expect(a).toMatchObject({ handle: "jo-doe-x", email: "jo.doe+x@example.com", role: "super_admin", githubId: null });
  expect(db.query("SELECT count(*) AS n FROM settings WHERE key = 'SUPER_ADMIN_CLAIM'").get()).toEqual({ n: 0 });
  const b = google(db, "g2", "jo.doe+x@other.com", true); // claim already consumed by the caller: only a presented claim promotes
  expect(b.handle).toBe("jo-doe-x-2");
  const again = upsertGoogleUser(db, { sub: "g1", email: "new@example.com", displayName: "Jo" });
  expect(again).toMatchObject({ id: a.id, email: "new@example.com", displayName: "Jo", role: "super_admin" });
  expect(google(db, "g4", "x@e.com")).toMatchObject({ role: "user", handle: "user" }); // too short a local part
  expect(google(db, "g5", "@e.com").handle).toBe("user-2");
});

test("role invite is applied once at first sign-in", () => {
  const { db, root } = team();
  expect(addTeamMember(db, actor(root), "New@Example.com", "admin")).toEqual({ ok: true, how: "invited" });
  expect(listRoleInvites(db).map((i) => i.email)).toEqual(["new@example.com"]);
  expect(google(db, "g9", "new@example.com").role).toBe("admin");
  expect(listRoleInvites(db)).toEqual([]);
  expect(addTeamMember(db, actor(root), "pat@example.com", "admin")).toMatchObject({ ok: true, how: "promoted" });
  expect(getUserByHandle(db, "pat")!.role).toBe("admin");
});

test("only super_admins change roles; admins cannot act on super_admins", () => {
  const { db, root, admin, pat } = team();
  expect(setUserRole(db, actor(admin), pat.id, "admin")).toEqual({ ok: false, code: "forbidden" });
  expect(banUser(db, actor(admin), root.id, "x")).toEqual({ ok: false, code: "forbidden" });
  expect(addTeamMember(db, actor(admin), "q@e.com", "admin")).toEqual({ ok: false, code: "forbidden" });
  expect(setUserRole(db, actor(root), 999, "admin")).toEqual({ ok: false, code: "not_found" });
  expect(banUser(db, actor(admin), pat.id, "spam")).toEqual({ ok: true });
});

test("last active super_admin cannot be demoted, banned, deactivated or deleted; a second one frees the first", () => {
  const { db, root, admin: admin0 } = team();
  const r = actor(root);
  const admin = { ...admin0, role: "super_admin" as const }; // acts as super_admin once promoted below
  const refused = { ok: false, code: "last_super_admin" } as const;
  expect(setUserRole(db, r, root.id, "admin")).toEqual(refused);
  expect(banUser(db, r, root.id, "x")).toEqual(refused);
  expect(deactivateUser(db, r, root.id)).toEqual(refused);
  expect(deleteUser(db, r, root.id)).toEqual(refused);
  expect(() => sqliteAuthStore(db).deleteAccount(root.id)).toThrow(LastSuperAdminError);
  expect(getUserById(db, root.id)).toMatchObject({ role: "super_admin", bannedAt: null });
  expect(setUserRole(db, r, admin.id, "super_admin")).toEqual({ ok: true });
  expect(setUserRole(db, r, root.id, "admin")).toEqual({ ok: true });
  // the remaining one is now the last
  expect(deactivateUser(db, actor(admin), admin.id)).toEqual(refused);
  // a deactivated super_admin does not count as active
  expect(setUserRole(db, actor(admin), root.id, "super_admin")).toEqual({ ok: true });
  expect(deactivateUser(db, actor(admin), root.id)).toEqual({ ok: true });
  expect(deactivateUser(db, actor(admin), admin.id)).toEqual(refused);
});

test("ban revokes sessions and tokens, unlists agents, hides content, writes an audit row; unban restores sign-in", () => {
  const { db, root } = team();
  const store = sqliteAuthStore(db);
  const author = user(db, "bob");
  const a = agent(db, author.id, "bot");
  publishListed(db, a);
  const other = agent(db, root.id, "rb");
  upsertReview(db, { agentId: other.id, userId: author.id, rating: 5 });
  addComment(db, { agentId: other.id, userId: author.id, body: "hi" });
  store.createSession({ idHash: "s", userId: author.id, expiresAt: Date.now() + 1e6, createdAt: Date.now() });
  store.createToken({ userId: author.id, name: "t", tokenHash: "th", scopes: ["publish"], createdAt: Date.now() });

  expect(banUser(db, actor(root), author.id, "spam")).toEqual({ ok: true });
  expect(store.getSession("s")).toBeNull();
  expect(store.findTokenByHash("th")!.revokedAt).not.toBeNull();
  expect(getUserById(db, author.id)).toMatchObject({ banReason: "spam" });
  expect(getAgentById(db, a.id)!.status).toBe("unlisted");
  expect(getAgentById(db, other.id)).toMatchObject({ ratingCount: 0, ratingAvg: 0 });
  expect(db.query("SELECT count(*) AS n FROM comments WHERE hidden_at IS NULL").get()).toEqual({ n: 0 });
  expect(listModerationLog(db).items[0]).toMatchObject({ actorId: root.id, action: "user.ban", targetKind: "user", targetId: author.id, reason: "spam" });

  expect(unbanUser(db, actor(root), author.id)).toEqual({ ok: true });
  expect(getUserById(db, author.id)).toMatchObject({ bannedAt: null, banReason: null });
  expect(listModerationLog(db).items.map((e) => e.action).slice(0, 2)).toEqual(["user.unban", "user.ban"]);
});

test("deactivate keeps content and revokes access; reactivate; delete frees google identity", () => {
  const { db, root, pat } = team();
  const store = sqliteAuthStore(db);
  store.createSession({ idHash: "s2", userId: pat.id, expiresAt: Date.now() + 1e6, createdAt: Date.now() });
  expect(deactivateUser(db, actor(root), pat.id)).toEqual({ ok: true });
  expect(store.getSession("s2")).toBeNull();
  expect(store.getUser(pat.id)!.deactivatedAt).not.toBeNull();
  expect(reactivateUser(db, actor(root), pat.id)).toEqual({ ok: true });
  expect(store.getUser(pat.id)!.deactivatedAt).toBeNull();
  expect(deleteUser(db, actor(root), pat.id, "gdpr")).toEqual({ ok: true });
  expect(getUserById(db, pat.id)).toMatchObject({ googleSub: null, email: null, role: "user" });
  expect(getUserById(db, pat.id)!.bannedAt).not.toBeNull(); // tombstone can never sign in
  expect(google(db, "g3", "pat@example.com").id).not.toBe(pat.id); // same Google account starts fresh
});

test("handle changes until the first published version, then frozen", () => {
  const db = freshDb();
  const u = google(db, "g1", "ann@example.com");
  expect(setHandle(db, u.id, "ann-dev")).toBe("ok");
  expect(setHandle(db, u.id, "Bad Handle!")).toBe("invalid");
  expect(setHandle(db, google(db, "g2", "b@example.com").id, "ANN-dev")).toBe("taken");
  const a = agent(db, u.id, "bot");
  publishVersion(db, version(a.id, "1.0.0"));
  expect(setHandle(db, u.id, "ann-two")).toBe("locked");
  expect(sqliteAuthStore(db).getUser(u.id)!.handleLocked).toBe(true);
});

test("listUsers searches, filters and pages", () => {
  const { db, root, pat } = team();
  createLocalUser(db, "localdude", "hash");
  banUser(db, actor(root), pat.id, "x");
  expect(listUsers(db, { q: "ROOT" }).items.map((u) => u.handle)).toEqual(["root"]);
  expect(listUsers(db, { q: "example.com" }).items.length).toBe(3);
  expect(listUsers(db, { q: "%" }).items).toEqual([]); // wildcard is escaped
  expect(listUsers(db, { role: "admin" }).items.map((u) => u.handle)).toEqual(["admin"]);
  expect(listUsers(db, { status: "banned" }).items.map((u) => u.handle)).toEqual(["pat"]);
  expect(listUsers(db, { status: "active" }).items.length).toBe(3);
  const p1 = listUsers(db, { limit: 2 });
  expect([p1.items.length, p1.total]).toEqual([2, 4]);
  const p2 = listUsers(db, { limit: 2, page: 2 });
  expect(p2.items.map((u) => u.id)).not.toContain(p1.items[0]!.id);
  expect(listUsers(db, { limit: 2, page: 3 }).items).toEqual([]);
});

test("listUsers sorts, counts bots and returns facet counts that ignore their own filter", () => {
  const { db, root, pat } = team();
  banUser(db, actor(root), pat.id, "x");
  const handles = (o: Parameters<typeof listUsers>[1]) => listUsers(db, o).items.map((u) => u.handle);
  expect(handles({ sort: "handle" })).toEqual([...handles({ sort: "handle" })].sort());
  expect(handles({ sort: "-handle" })).toEqual(handles({ sort: "handle" }).reverse());
  const banned = listUsers(db, { status: "banned" });
  expect(banned.total).toBe(1);
  // the status facet still counts every status; the role facet only counts banned users
  expect(banned.facets.status).toEqual({ active: 2, banned: 1, deactivated: 0 });
  expect(Object.values(banned.facets.role).reduce((a, b) => a + b)).toBe(1);
  expect(listUsers(db).items.every((u) => u.bots === 0)).toBe(true);
});

test("expired sessions are pruned and sessions of one user can be dropped", () => {
  const db = freshDb();
  const s = sqliteAuthStore(db);
  const u = user(db, "zed");
  s.createSession({ idHash: "old", userId: u.id, expiresAt: 100, createdAt: 1 });
  s.createSession({ idHash: "new", userId: u.id, expiresAt: 10_000, createdAt: 1 });
  expect(s.deleteExpiredSessions(5000)).toBe(1);
  s.deleteSessionsForUser(u.id);
  expect(s.getSession("new")).toBeNull();
});
