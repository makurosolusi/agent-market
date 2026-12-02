import { afterAll, beforeAll, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { listModerationLog, setRole } from "../src/db/index.ts";
import { user } from "./db.fixture.ts";
import { pack, packWorld, type PackWorld } from "./packs.fixture.ts";

let w: PackWorld;
const status = () => (w.m.db.query("SELECT status FROM packs WHERE slug = 'team'").get() as { status: string }).status;
const packLog = () => listModerationLog(w.m.db).items.filter((e) => e.targetKind === "pack").map((e) => [e.action, e.actorId]);
const id = (h: string) => (w.m.db.query("SELECT id FROM users WHERE handle = ?").get(h) as { id: number }).id;

beforeAll(async () => {
  w = await packWorld();
  for (const [h, role] of [["mod", "admin"], ["root", "super_admin"]] as const) {
    const u = user(w.m.db, h);
    setRole(w.m.db, u.id, role);
    w.tok[h] = issueToken(w.m.store, u.id, "t", ["publish"], Date.now()).token;
  }
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug: "team" }))).status).toBe(201);
});
afterAll(() => w.m.stop());

test("a normal user cannot moderate another author's pack", async () => {
  const r = await w.call("bob", "PATCH", "/v1/packs/ann/team", { status: "removed" });
  expect(r.status).toBe(403);
  expect(status()).toBe("listed");
  expect(packLog()).toEqual([]);
});

test("an admin unlists, relists and removes another author's pack; each action is logged with the actor", async () => {
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { status: "unlisted" })).status).toBe(204);
  expect(status()).toBe("unlisted");
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { status: "listed" })).status).toBe(204);
  expect((await w.call("root", "PATCH", "/v1/packs/ann/team", { status: "removed" })).status).toBe(204);
  expect(status()).toBe("removed");
  expect((await w.m.get("/v1/packs/ann/team")).status).toBe(404);
  expect(packLog()).toEqual([["pack.removed", id("root")], ["pack.listed", id("mod")], ["pack.unlisted", id("mod")]]);
});

test("an admin can relist a removed pack, but the author still gets 404 and cannot rewrite it", async () => {
  expect((await w.call("ann", "PATCH", "/v1/packs/ann/team", { status: "listed" })).status).toBe(404);
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { status: "listed" })).status).toBe(204);
  expect(status()).toBe("listed");
});

test("an admin may change status only, never another author's category or tags", async () => {
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { category: "testing" })).status).toBe(403);
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { tags: ["x"] })).status).toBe(403);
});
