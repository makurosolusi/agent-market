import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { sha256Hex } from "../src/auth/auth.crypto.ts";
import { getUserByHandle, listModerationLog, setRole } from "../src/db/index.ts";
import { setSettings } from "../src/settings/settings.store.ts";
import { pushLog, readLogs, recordRequestError } from "../src/dev/logs.buffer.ts";
import { ORIGIN, startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

let m: Market;
const id: Record<string, number> = {};
const tok: Record<string, string> = {};

beforeEach(async () => {
  m = await startMarket();
  for (const [h, role] of [["root", "super_admin"], ["adm", "admin"], ["joe", "user"]] as const) {
    id[h] = user(m.db, h).id;
    setRole(m.db, id[h]!, role);
    tok[h] = issueToken(m.store, id[h]!, "t", ["publish"], Date.now()).token;
  }
});
afterEach(() => m.stop());

const send = (who: string, method: string, path: string, body?: unknown) =>
  m.get(path, { method, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

const session = (userId: number) => {
  const sid = `sid-${userId}-${Math.random()}`;
  m.store.createSession({ idHash: sha256Hex(sid), userId, expiresAt: Date.now() + 60_000, createdAt: Date.now() });
  return { cookie: `__Host-session=${sid}`, origin: ORIGIN };
};

describe("role checks", () => {
  test("admin and user get 403 on every /v1/dev/* route; anonymous 401; super_admin 200", async () => {
    for (const path of ["/v1/dev/users", "/v1/dev/system", "/v1/dev/logs", "/v1/dev/flags", "/v1/dev/team"]) {
      expect([path, (await send("adm", "GET", path)).status]).toEqual([path, 403]);
      expect([path, (await send("joe", "GET", path)).status]).toEqual([path, 403]);
      expect([path, (await m.get(path)).status]).toEqual([path, 401]);
      expect([path, (await send("root", "GET", path)).status]).toEqual([path, 200]);
    }
    expect((await send("adm", "POST", `/v1/dev/users/${id.joe}/ban`, { reason: "x" })).status).toBe(403);
  });
});

describe("users", () => {
  test("list: search, role/status filters, sort, pages with a total, facets and the active super admin count", async () => {
    for (let i = 0; i < 55; i++) user(m.db, `bulk${i}`);
    const first = await (await send("root", "GET", "/v1/dev/users")).json();
    expect(first.items).toHaveLength(50);
    expect([first.total, first.activeSuperAdmins, first.facets.role]).toEqual([58, 1, { user: 56, admin: 1, super_admin: 1 }]);
    expect(first.items[0]).toMatchObject({ bots: 0 });
    const second = await (await send("root", "GET", "/v1/dev/users?page=2")).json();
    expect(second.items).toHaveLength(8);
    const small = await (await send("root", "GET", "/v1/dev/users?sort=handle&limit=10&page=1")).json();
    expect(small.items.map((u: { handle: string }) => u.handle).slice(0, 3)).toEqual(["adm", "bulk0", "bulk1"]);
    expect((await send("root", "GET", "/v1/dev/users?sort=nope")).status).toBe(400);
    const found = await (await send("root", "GET", "/v1/dev/users?q=adm")).json();
    expect(found.items.map((u: { handle: string }) => u.handle)).toEqual(["adm"]);
    expect(found.items[0]).toMatchObject({ role: "admin", status: "active" });
    const supers = await (await send("root", "GET", "/v1/dev/users?role=super_admin")).json();
    expect(supers.items.map((u: { handle: string }) => u.handle)).toEqual(["root"]);
    expect((await send("root", "GET", "/v1/dev/users?status=weird")).status).toBe(400);
  });

  test("ban needs a reason, revokes sessions and tokens, shows in the audit trail; unban restores", async () => {
    const s = session(id.joe!);
    expect((await m.get("/v1/me", { headers: s })).status).toBe(200);
    expect((await send("root", "POST", `/v1/dev/users/${id.joe}/ban`, {})).status).toBe(400);
    expect((await send("root", "POST", `/v1/dev/users/${id.joe}/ban`, { reason: "spam" })).status).toBe(204);
    expect((await m.get("/v1/me", { headers: s })).status).toBe(401);
    expect((await send("joe", "GET", "/v1/me")).status).toBe(401);
    const banned = await (await send("root", "GET", "/v1/dev/users?status=banned")).json();
    expect(banned.items).toMatchObject([{ handle: "joe", banReason: "spam" }]);
    expect((await send("root", "POST", `/v1/dev/users/${id.joe}/unban`)).status).toBe(204);
    const trail = await (await send("root", "GET", `/v1/dev/users/${id.joe}/audit`)).json();
    expect(trail.items.map((e: { action: string }) => e.action)).toEqual(["user.unban", "user.ban"]);
    expect(trail.items[1]).toMatchObject({ actorId: id.root, actorHandle: "root", reason: "spam" });
  });

  test("detail: the user, live sessions, their bots; 404 for nobody", async () => {
    session(id.joe!);
    const d = await (await send("root", "GET", `/v1/dev/users/${id.joe}`)).json();
    expect(d).toMatchObject({ user: { handle: "joe", status: "active" }, sessions: 1, bots: [], activeSuperAdmins: 1 });
    expect((await send("root", "GET", "/v1/dev/users/99999")).status).toBe(404);
    expect((await send("adm", "GET", `/v1/dev/users/${id.joe}`)).status).toBe(403);
  });

  test("one audit row per action: deactivate, reactivate, role, signout, delete", async () => {
    const s = session(id.joe!);
    for (const [action, body] of [["deactivate", undefined], ["reactivate", undefined], ["role", { role: "admin" }], ["signout", undefined], ["delete", { reason: "asked" }]] as const) {
      expect([action, (await send("root", "POST", `/v1/dev/users/${id.joe}/${action}`, body)).status]).toEqual([action, 204]);
    }
    expect((await m.get("/v1/me", { headers: s })).status).toBe(401);
    const actions = listModerationLog(m.db, { limit: 50 }).items.filter((e) => e.targetId === id.joe).map((e) => e.action);
    expect(actions).toEqual(["user.delete", "user.signout", "user.set_role", "user.reactivate", "user.deactivate"]);
    expect((await send("root", "POST", "/v1/dev/users/99999/ban", { reason: "x" })).status).toBe(404);
    expect((await send("root", "POST", `/v1/dev/users/${id.adm}/role`, { role: "god" })).status).toBe(400);
  });

  test("the last active super_admin cannot be demoted, banned, deactivated or deleted (409)", async () => {
    for (const [action, body] of [["role", { role: "admin" }], ["ban", { reason: "x" }], ["deactivate", {}], ["delete", {}]] as const) {
      const r = await send("root", "POST", `/v1/dev/users/${id.root}/${action}`, body);
      expect([action, r.status, (await r.json()).error.code]).toEqual([action, 409, "last_super_admin"]);
    }
    expect((await send("root", "POST", `/v1/dev/users/${id.adm}/role`, { role: "super_admin" })).status).toBe(204);
    expect((await send("root", "POST", `/v1/dev/users/${id.root}/role`, { role: "admin" })).status).toBe(204);
  });

  test("team: an unknown email becomes an invite; a known one is promoted; bad input 400", async () => {
    m.db.query("UPDATE users SET email = 'joe@example.com' WHERE id = ?").run(id.joe!);
    expect(await (await send("root", "POST", "/v1/dev/team", { email: "Joe@example.com", role: "admin" })).json()).toEqual({ how: "promoted" });
    expect(getUserByHandle(m.db, "joe")!.role).toBe("admin");
    expect(await (await send("root", "POST", "/v1/dev/team", { email: "new@example.com", role: "super_admin" })).json()).toEqual({ how: "invited" });
    const team = await (await send("root", "GET", "/v1/dev/team")).json();
    expect(team.items).toMatchObject([{ email: "new@example.com", role: "super_admin", invitedByHandle: "root" }]);
    expect(team.members.map((u: { handle: string }) => u.handle)).toEqual(["root", "adm", "joe"]);
    expect((await send("root", "DELETE", "/v1/dev/team/new%40example.com")).status).toBe(204);
    expect((await send("root", "POST", "/v1/dev/team", { email: "nope", role: "admin" })).status).toBe(400);
    expect((await send("root", "POST", "/v1/dev/team", { email: "a@b.co", role: "user" })).status).toBe(400);
  });
});

describe("system, flags, maintenance, logs", () => {
  test("system info: version, migrations, signing keys, settings sources without values", async () => {
    setSettings(m.db, { ANTHROPIC_API_KEY: "sk-test-only-secret" });
    const res = await send("root", "GET", "/v1/dev/system");
    const text = await res.text();
    expect(text).not.toContain("sk-test-only-secret");
    const s = JSON.parse(text);
    expect(s.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(s.migrations.applied).toBe(s.migrations.latest);
    expect(s.dbSizeBytes).toBeGreaterThan(0);
    expect(s.signingKeys).toMatchObject([{ keyId: "test-api-a", active: true }]);
    expect(s.settings).toContainEqual({ key: "ANTHROPIC_API_KEY", source: "db" });
    expect((await send("root", "POST", "/v1/dev/system/prune-sessions")).status).toBe(200);
    const backup = await send("root", "POST", "/v1/dev/system/backup");
    expect(backup.status).toBe(201);
    expect((await backup.json()).file).toMatch(/^backups\/market-.+\.db$/);
    const after = await (await send("root", "GET", "/v1/dev/system")).json();
    expect(after.backups.count).toBe(s.backups?.count === undefined ? 1 : s.backups.count + 1);
    expect(after.backups.latest.bytes).toBeGreaterThan(0);
  });

  test("maintenance blocks writes for everyone but super_admins and is audited by key name", async () => {
    expect((await send("root", "PUT", "/v1/dev/flags/MAINTENANCE", { on: true })).status).toBe(200);
    const blocked = await send("joe", "POST", "/v1/reports", { kind: "user", target: "adm", reason: "spam" });
    expect(blocked.status).toBe(503);
    expect((await blocked.json()).error.code).toBe("maintenance");
    expect((await send("adm", "PUT", "/v1/admin/featured", { ids: [] })).status).toBe(503);
    expect((await send("joe", "GET", "/v1/agents")).status).toBe(200);
    expect((await send("root", "PUT", "/v1/admin/featured", { ids: [] })).status).toBe(200);
    const flags = await (await send("root", "GET", "/v1/dev/flags")).json();
    expect(flags.items).toContainEqual({ key: "MAINTENANCE", on: true, fromEnv: false, isDefault: false });
    // no local password accounts here: unset LOCAL_LOGIN defaults to off
    expect(flags.items).toContainEqual({ key: "LOCAL_LOGIN", on: false, fromEnv: false, isDefault: true });
    expect(await (await send("root", "PUT", "/v1/dev/flags/LOCAL_LOGIN", { on: true, note: "drill" })).json()).toEqual({ key: "LOCAL_LOGIN", on: true, fromEnv: false, isDefault: false });
    expect(listModerationLog(m.db).items.map((e) => e.action)).toContain("featured.set");
    expect(listModerationLog(m.db).items.filter((e) => e.targetKind === "setting").map((e) => [e.action, e.reason])).toEqual([["setting.change", "LOCAL_LOGIN: drill"], ["setting.change", "MAINTENANCE"]]);
    expect((await send("root", "PUT", "/v1/dev/flags/NOPE", { on: true })).status).toBe(404);
    expect((await send("root", "PUT", "/v1/dev/flags/GITHUB_LOGIN", { on: "yes" })).status).toBe(400);
  });

  test("logs: console lines and request errors are kept, emails and secrets masked", async () => {
    pushLog("warn", "console", "login by jo.doe+x@example.com with token=abc123 Bearer xyz");
    recordRequestError("GET", "/v1/x", 500, 7, "boom for a@b.io");
    const text = await (await send("root", "GET", "/v1/dev/logs?q=login")).text();
    expect(text).not.toContain("@example.com");
    expect(text).not.toContain("abc123");
    expect(text).toContain("<email>");
    const errs = readLogs({ kind: "request" }).at(-1)!;
    expect(errs.text).toBe("500 GET /v1/x user=7 boom for <email>");
    expect(readLogs().some((l) => /@[a-z]+\.[a-z]+/i.test(l.text))).toBe(false);
  });
});

test("/v1/me/hires is wired into the router", async () => {
  const r = await send("joe", "GET", "/v1/me/hires");
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ items: [], nextCursor: null, total: 0 });
});
