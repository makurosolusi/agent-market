import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { sha256Hex } from "../src/auth/auth.crypto.ts";
import { issueToken, verifyToken } from "../src/auth/api.token.ts";
import { MIGRATIONS } from "../src/db/db.schema.ts";
import { addComment, listComments, listReviews, migrate, recordHire, upsertReview } from "../src/db/index.ts";
import { parseAgentList, parseError } from "../src/contract/contract.validate.ts";
import { handleMyHires } from "../src/api/me.api.ts";
import { listedAgent, ORIGIN, startMarket, type Market } from "./api.fixture.ts";

let m: Market;
beforeAll(async () => { m = await startMarket(); });
afterAll(() => m.stop());

test("sqlite auth store: user, session, token round trip", () => {
  const u = m.store.upsertUser({ githubId: 77, handle: "octo", displayName: "Octo", avatarUrl: null });
  expect(m.store.updateUser(u.id, { showHiresPublic: true, displayName: "New" })).toMatchObject({ showHiresPublic: true, displayName: "New" });
  m.store.createSession({ idHash: "h1", userId: u.id, expiresAt: 5_000, createdAt: 1_000 });
  expect(m.store.getSession("h1")).toEqual({ userId: u.id, expiresAt: 5_000 });
  const { token, record } = issueToken(m.store, u.id, "cli", ["publish"], 1_000);
  expect(m.db.query("SELECT token_hash FROM api_tokens").get()).toEqual({ token_hash: sha256Hex(token) });
  expect(verifyToken(m.store, token, 2_000)).not.toBeNull();
  expect(m.store.findTokenByHash(sha256Hex(token))!.lastUsedAt).toBe(2_000);
  expect(m.store.revokeToken(u.id + 1, record.id, 3_000)).toBe(false);
  expect(m.store.revokeToken(u.id, record.id, 3_000)).toBe(true);
  expect(verifyToken(m.store, token, 4_000)).toBeNull();
});

test("DELETE /v1/me anonymises reviews/comments, drops hires/tokens/sessions and unlists agents", async () => {
  const { author, agent } = await listedAgent(m.db, m.signer, "leaver", "mine", "body");
  const other = await listedAgent(m.db, m.signer, "stayer", "theirs", "body2");
  // the leaver also reviews and comments on someone else's agent, and hires it
  upsertReview(m.db, { agentId: other.agent.id, userId: author.id, rating: 4, body: "good" });
  const cid = addComment(m.db, { agentId: other.agent.id, userId: author.id, body: "nice" });
  addComment(m.db, { agentId: other.agent.id, userId: other.author.id, body: "thanks", parentId: cid });
  recordHire(m.db, { userId: author.id, agentId: other.agent.id, version: "1.0.0" });
  const { token } = issueToken(m.store, author.id, "cli", ["publish"], Date.now());
  m.store.createSession({ idHash: sha256Hex("sid-leaver"), userId: author.id, expiresAt: Date.now() + 60_000, createdAt: Date.now() });

  const noOrigin = await m.get("/v1/me", { method: "DELETE", headers: { cookie: "__Host-session=sid-leaver" } });
  expect(noOrigin.status).toBe(403);
  const res = await m.get("/v1/me", { method: "DELETE", headers: { cookie: "__Host-session=sid-leaver", origin: ORIGIN } });
  expect(res.status).toBe(204);

  const reviews = listReviews(m.db, other.agent.id).items;
  expect(reviews).toHaveLength(1);
  expect(reviews[0]).toMatchObject({ handle: "deleted user", userId: null, body: "good", rating: 4 });
  const comments = listComments(m.db, other.agent.id).items;
  expect(comments.map((c) => c.handle).sort()).toEqual(["deleted user", "stayer"]);
  expect(m.db.query("SELECT count(*) AS n FROM hires WHERE user_id = ?").get(author.id)).toEqual({ n: 0 });
  expect(m.db.query("SELECT count(*) AS n FROM api_tokens WHERE user_id = ?").get(author.id)).toEqual({ n: 0 });
  expect(m.db.query("SELECT count(*) AS n FROM sessions WHERE user_id = ?").get(author.id)).toEqual({ n: 0 });
  expect(verifyToken(m.store, token, Date.now())).toBeNull();
  // the session no longer authenticates, and personal fields are wiped
  expect((await m.get("/v1/me", { headers: { cookie: "__Host-session=sid-leaver" } })).status).toBe(401);
  expect(m.db.query("SELECT display_name, avatar_url, banned_at IS NOT NULL AS banned FROM users WHERE id = ?").get(author.id)).toEqual({ display_name: null, avatar_url: null, banned: 1 });

  // agent unlisted, but its versions stay downloadable for installed users
  expect(m.db.query("SELECT status FROM agents WHERE id = ?").get(agent.id)).toEqual({ status: "unlisted" });
  const list = parseAgentList(await (await m.get("/v1/agents")).json());
  expect(list.items.map((i) => i.id)).toEqual(["stayer/theirs"]);
  expect((await m.get("/v1/agents/leaver/mine/versions/1.0.0/file")).status).toBe(200);
  expect(parseError(await (await m.get("/v1/agents/leaver/mine")).json()).error.code).toBe("not_found");
});

test("deleting a user without agents frees the handle", async () => {
  const u = m.store.upsertUser({ githubId: 555, handle: "plain", displayName: "P", avatarUrl: null });
  m.store.deleteAccount(u.id);
  expect(m.db.query("SELECT handle, github_id FROM users WHERE id = ?").get(u.id)).toEqual({ handle: `deleted-${u.id}`, github_id: -u.id });
  expect(m.store.upsertUser({ githubId: 555, handle: "plain", displayName: "P", avatarUrl: null }).id).not.toBe(u.id);
});

test("migration 2 keeps existing reviews and comments and is safe to re-run", () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  db.run(MIGRATIONS[0] as string);
  db.run("PRAGMA user_version = 1");
  db.run("INSERT INTO users (id, github_id, handle, created_at) VALUES (1, 1, 'a', 'x')");
  db.run("INSERT INTO agents (id, author_id, slug, title, summary, category, license, created_at, updated_at) VALUES (1, 1, 's', 't', 's', 'c', 'MIT', 'x', 'x')");
  db.run("INSERT INTO reviews (agent_id, user_id, rating, created_at, updated_at) VALUES (1, 1, 5, 'x', 'x')");
  db.run("INSERT INTO comments (agent_id, user_id, body, created_at) VALUES (1, 1, 'top', 'x')");
  db.run("INSERT INTO comments (agent_id, user_id, parent_id, body, created_at) VALUES (1, 1, 1, 'reply', 'x')");
  migrate(db);
  expect(db.query("SELECT count(*) AS n FROM reviews").get()).toEqual({ n: 1 });
  expect(db.query("SELECT count(*) AS n FROM comments WHERE parent_id = 1").get()).toEqual({ n: 1 });
  db.run("UPDATE reviews SET user_id = NULL"); // nullable now
  db.run("PRAGMA user_version = 1");
  migrate(db); // re-running the entry on a migrated db must not lose rows
  expect(db.query("SELECT count(*) AS n FROM reviews").get()).toEqual({ n: 1 });
  expect(() => db.run("INSERT INTO comments (agent_id, user_id, parent_id, body, created_at) VALUES (1, 1, 999, 'orphan', 'x')")).toThrow(/FOREIGN KEY/);
});

// --- /profile API (T4): handle, hires, logout-all, delete guard ---
const signIn = (userId: number, sid: string) => {
  m.store.createSession({ idHash: sha256Hex(sid), userId, expiresAt: Date.now() + 60_000, createdAt: Date.now() });
  return { cookie: `__Host-session=${sid}`, origin: ORIGIN };
};
const json = (h: Record<string, string>, body: unknown) => ({ method: "PATCH", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(body) });

test("GET /v1/me carries the private email and handleLocked; PATCH handle works until the first publish", async () => {
  const u = m.store.upsertGoogleUser({ sub: "g-handle", email: "Handy@example.com", displayName: "Handy" });
  const h = signIn(u.id, "sid-handle");
  expect(await (await m.get("/v1/me", { headers: h })).json()).toMatchObject({ email: "handy@example.com", handleLocked: false, role: "user" });
  expect((await (await m.get("/v1/me", { headers: h })).json()).createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);
  const ok = await m.get("/v1/me", json(h, { handle: "handy-two" }));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ handle: "handy-two" });
  const bad = await m.get("/v1/me", json(h, { handle: "-no" }));
  expect(bad.status).toBe(400);
  m.store.upsertUser({ githubId: 9001, handle: "taken-one", displayName: "T", avatarUrl: null });
  const taken = await m.get("/v1/me", json(h, { handle: "Taken-One" }));
  expect([taken.status, (await taken.json()).error.code]).toEqual([409, "handle_taken"]);
});

test("PATCH handle is refused (409 handle_locked) after the first published version", async () => {
  const { author } = await listedAgent(m.db, m.signer, "locked-author", "bot", "body");
  const h = signIn(author.id, "sid-locked");
  const res = await m.get("/v1/me", json(h, { handle: "renamed" }));
  expect([res.status, (await res.json()).error.code]).toEqual([409, "handle_locked"]);
  expect(await (await m.get("/v1/me", { headers: h })).json()).toMatchObject({ handle: "locked-author", handleLocked: true });
});

test("GET /v1/me/hires is paginated, newest first, own hires only, and needs a session", async () => {
  const hirer = m.store.upsertUser({ githubId: 9100, handle: "hirer", displayName: "H", avatarUrl: null });
  const other = m.store.upsertUser({ githubId: 9101, handle: "other-hirer", displayName: "O", avatarUrl: null });
  const h = signIn(hirer.id, "sid-hirer");
  const bots = [];
  for (const slug of ["h1", "h2", "h3"]) bots.push((await listedAgent(m.db, m.signer, "hire-author", slug, `b-${slug}`)).agent);
  for (const b of bots) recordHire(m.db, { userId: hirer.id, agentId: b.id, version: "1.0.0" });
  recordHire(m.db, { userId: other.id, agentId: bots[0]!.id, version: "1.0.0" });
  const deps = { db: m.db, cfg: { origin: ORIGIN } as never, store: m.store, now: Date.now };
  const call = (qs: string, headers: Record<string, string> = h) => handleMyHires(new Request(`${ORIGIN}/v1/me/hires${qs}`, { headers }), deps)!;

  expect((await call("", {})).status).toBe(401);
  const p1 = await (await call("?limit=2")).json();
  expect(p1.items).toHaveLength(2);
  expect(p1.nextCursor).toBeString();
  expect(p1.total).toBe(3);
  const p2 = await (await call(`?limit=2&cursor=${p1.nextCursor}`)).json();
  expect(p2.items).toHaveLength(1);
  expect(p2.nextCursor).toBeNull();
  const ids = [...p1.items, ...p2.items].map((i: { id: string }) => i.id);
  expect(new Set(ids).size).toBe(3);
  expect(ids.every((i) => i.startsWith("hire-author/"))).toBe(true);
  expect(p1.items[0]).toMatchObject({ title: expect.any(String), version: "1.0.0" });
  expect((await call("?cursor=%%%")).status).toBe(400);
});

test("POST /v1/me/logout-all ends every session of the user, not of others", async () => {
  const a = m.store.upsertUser({ githubId: 9200, handle: "multi", displayName: "M", avatarUrl: null });
  const b = m.store.upsertUser({ githubId: 9201, handle: "bystander", displayName: "B", avatarUrl: null });
  const h1 = signIn(a.id, "sid-a1");
  const h2 = signIn(a.id, "sid-a2");
  const hb = signIn(b.id, "sid-b1");
  expect((await m.get("/v1/me/logout-all", { method: "POST", headers: h1 })).status).toBe(204);
  expect((await m.get("/v1/me", { headers: h1 })).status).toBe(401);
  expect((await m.get("/v1/me", { headers: h2 })).status).toBe(401);
  expect((await m.get("/v1/me", { headers: hb })).status).toBe(200);
});

test("DELETE /v1/me answers 409 last_super_admin for the only super admin and keeps the account", async () => {
  const boss = m.store.upsertGoogleUser({ sub: "g-boss", email: "boss@example.com", claimSuperAdmin: true });
  const h = signIn(boss.id, "sid-boss");
  const res = await m.get("/v1/me", { method: "DELETE", headers: h });
  expect([res.status, (await res.json()).error.code]).toEqual([409, "last_super_admin"]);
  expect(m.store.getUser(boss.id)).toMatchObject({ role: "super_admin", bannedAt: null });
});
