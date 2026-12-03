import { afterAll, beforeAll, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { parsePackList } from "../src/contract/contract.pack.validate.ts";
import { listModerationLog, setRole } from "../src/db/index.ts";
import { user } from "./db.fixture.ts";
import { pack, packWorld, yank, type PackWorld } from "./packs.fixture.ts";

let w: PackWorld;
const packsOf = async (agent: string, qs = "") => parsePackList(await (await w.m.get(`/v1/agents/${agent}/packs${qs}`)).json());
const detail = async (who: string | null) => (await (await w.call(who, "GET", "/v1/packs/ann/team")).json()) as { moderation?: { status: string; by: string } };

beforeAll(async () => {
  w = await packWorld();
  const mod = user(w.m.db, "mod");
  setRole(w.m.db, mod.id, "admin");
  w.tok.mod = issueToken(w.m.store, mod.id, "t", ["publish"], Date.now()).token;
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug: "team" }))).status).toBe(201);
  expect((await w.call("bob", "POST", "/v1/packs", pack({ slug: "solo", name: "Solo", members: [{ id: "bob/other", version: "1.0.0" }] }))).status).toBe(201);
});
afterAll(() => w.m.stop());

test("GET /v1/agents/{a}/{s}/packs lists only listed packs that contain the bot, paginated", async () => {
  expect((await packsOf("bob/other")).items.map((p) => p.id).sort()).toEqual(["ann/team", "bob/solo"]);
  expect((await packsOf("ann/a1")).items.map((p) => p.id)).toEqual(["ann/team"]);
  expect((await packsOf("ann/a2")).items).toEqual([]);
  const first = await packsOf("bob/other", "?limit=1");
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).not.toBeNull();
  const second = await packsOf("bob/other", `?limit=1&cursor=${first.nextCursor}`);
  expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
  expect(second.nextCursor).toBeNull();
});

test("unknown bot is 404, a bad limit is 400, and unlisted or withdrawn packs drop out", async () => {
  expect((await w.m.get("/v1/agents/ann/nope/packs")).status).toBe(404);
  expect((await w.m.get("/v1/agents/ann/a1/packs?limit=x")).status).toBe(400);
  expect((await w.call("bob", "PATCH", "/v1/packs/bob/solo", { status: "unlisted" })).status).toBe(204);
  expect((await packsOf("bob/other")).items.map((p) => p.id)).toEqual(["ann/team"]);
  yank(w.m, "other");
  expect((await packsOf("bob/other")).items).toEqual([]);
});

test("the pack detail tells its author and admins the listing state and who set it, nobody else", async () => {
  expect((await detail(null)).moderation).toBeUndefined();
  expect((await detail("bob")).moderation).toBeUndefined();
  expect((await detail("ann")).moderation).toEqual({ status: "listed", by: "author" });
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { status: "unlisted", reason: "  off topic  " })).status).toBe(204);
  expect((await detail("ann")).moderation).toEqual({ status: "unlisted", by: "admin" });
  expect((await detail("mod")).moderation).toEqual({ status: "unlisted", by: "admin" });
  const mine = (await (await w.call("ann", "GET", "/v1/me/packs")).json()) as { items: { id: string; statusBy: string }[] };
  expect(mine.items.find((i) => i.id === "ann/team")!.statusBy).toBe("admin");
  expect(listModerationLog(w.m.db).items.find((e) => e.action === "pack.unlisted")!.reason).toBe("off topic");
});

test("an admin still reads a removed pack (to relist it); everyone else gets 404", async () => {
  expect((await w.call("mod", "PATCH", "/v1/packs/ann/team", { status: "removed" })).status).toBe(204);
  expect((await w.call("mod", "GET", "/v1/packs/ann/team")).status).toBe(200);
  expect((await w.call("ann", "GET", "/v1/packs/ann/team")).status).toBe(404);
  expect((await w.m.get("/v1/packs/ann/team")).status).toBe(404);
});
