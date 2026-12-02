import { afterAll, beforeAll, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { parseAgentDetail, parseAgentList, parseIndex } from "../src/contract/contract.validate.ts";
import { slugState } from "../src/db/index.ts";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

let m: Market;
const tok: Record<string, string> = {};
const auth = (who: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" } });
const act = (who: string, method: string, path: string, body?: unknown) => m.get(path, auth(who, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
const ids = async (path = "/v1/agents") => parseAgentList(await (await m.get(path)).json()).items.map((i) => i.id);
const FILE = "/v1/agents/ann/bot/versions/1.0.0/file";

beforeAll(async () => {
  m = await startMarket();
  await listedAgent(m.db, m.signer, "ann", "bot", "---\nname: bot\ntools: Read, Grep\n---\nbody\n");
  await listedAgent(m.db, m.signer, "ann", "other", "other body");
  for (const h of ["bob", "root"]) user(m.db, h);
  for (const h of ["ann", "bob", "root"]) tok[h] = issueToken(m.store, (m.db.query("SELECT id FROM users WHERE handle = ?").get(h) as { id: number }).id, "t", ["publish"], Date.now()).token;
  m.db.run("UPDATE users SET role = 'admin' WHERE handle = 'root'");
});
afterAll(() => m.stop());

test("archive: hidden from lists and search, owner view has the banner field, hire refused, install still served, not revoked", async () => {
  expect((await act("bob", "POST", "/v1/agents/ann/bot/archive")).status).toBe(403);
  expect((await act("ann", "POST", "/v1/agents/ann/bot/archive")).status).toBe(204);
  expect(await ids()).toEqual(["ann/other"]);
  expect(await ids("/v1/agents?q=bot")).toEqual([]);
  const pubDetail = await m.get("/v1/agents/ann/bot");
  expect(pubDetail.status).toBe(410);
  expect((await pubDetail.json()).error.code).toBe("archived");
  expect((await m.get("/v1/agents/ann/bot", auth("bob"))).status).toBe(410);
  const mine = await m.get("/v1/agents/ann/bot", auth("ann"));
  expect(parseAgentDetail(await mine.json()).archivedAt).toBeTruthy();
  expect(mine.headers.get("cache-control")).toBe("private, no-store");
  expect((await m.get("/v1/agents/ann/bot", auth("root"))).status).toBe(200);
  expect((await m.get("/v1/agents/ann/bot/versions/1.0.0")).status).toBe(200);
  expect((await m.get(FILE)).status).toBe(200);
  const idx = parseIndex(await (await m.get("/v1/index")).json());
  expect(idx.revoked).toEqual([]);
  expect(idx.changed.map((c) => c.id)).not.toContain("ann/bot");
  const mineList = await (await m.get("/v1/me/agents", auth("ann"))).json();
  expect(mineList.items.find((i: { id: string }) => i.id === "ann/bot").archivedAt).toBeTruthy();
  const log = m.db.query("SELECT action FROM moderation_log WHERE action IN ('archive','unarchive')").all();
  expect(log).toHaveLength(1);
});

test("unarchive restores the listing; an admin may archive another author's bot", async () => {
  expect((await act("ann", "POST", "/v1/agents/ann/bot/unarchive")).status).toBe(204);
  expect((await ids()).sort()).toEqual(["ann/bot", "ann/other"]);
  expect((await m.get("/v1/agents/ann/bot")).status).toBe(200);
  expect((await act("root", "POST", "/v1/agents/ann/other/archive")).status).toBe(204);
  expect(await ids()).toEqual(["ann/bot"]);
  expect((await act("root", "POST", "/v1/agents/ann/other/unarchive")).status).toBe(204);
});

test("delete needs the typed slug and the owner or an admin", async () => {
  expect((await act("bob", "DELETE", "/v1/agents/ann/bot", { confirm: "bot" })).status).toBe(403);
  const bad = await act("ann", "DELETE", "/v1/agents/ann/bot", { confirm: "nope" });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error.code).toBe("confirm_mismatch");
  expect((await m.get(FILE)).status).toBe(200);
});

test("delete: 410 on every route, gone from lists, revoked in the signed index, slug reserved, publishing blocked", async () => {
  expect((await act("ann", "DELETE", "/v1/agents/ann/bot", { confirm: "bot" })).status).toBe(204);
  expect(await ids()).toEqual(["ann/other"]);
  for (const p of ["/v1/agents/ann/bot", "/v1/agents/ann/bot/versions/1.0.0", FILE]) {
    const r = await m.get(p);
    expect(r.status).toBe(410);
    expect((await r.json()).error.code).toBe("deleted");
  }
  const idx = parseIndex(await (await m.get("/v1/index")).json());
  expect(idx.revoked).toEqual([expect.objectContaining({ id: "ann/bot", version: null, reason: "deleted by author" })]);
  expect((await m.get("/v1/me/agents", auth("ann")).then((r) => r.json())).items.map((i: { id: string }) => i.id)).toEqual(["ann/other"]);
  const again = await act("ann", "POST", "/v1/agents", { slug: "bot", title: "T", summary: "S", category: "review", license: "MIT" });
  expect(again.status).toBe(409);
  expect((await again.json()).error.code).toBe("slug_reserved");
  expect((await act("ann", "POST", "/v1/agents/ann/bot/archive")).status).toBe(404);
});

test("restore: admin only, within 30 days; the slug is released after the window", async () => {
  expect((await act("ann", "POST", "/v1/admin/agents/ann/bot/restore")).status).toBe(403);
  expect((await act("root", "POST", "/v1/admin/agents/ann/bot/restore")).status).toBe(204);
  expect((await ids()).sort()).toEqual(["ann/bot", "ann/other"]);
  expect(parseIndex(await (await m.get("/v1/index")).json()).revoked).toEqual([]);
  expect((await m.get(FILE)).status).toBe(200);
  expect((await act("root", "POST", "/v1/admin/agents/ann/bot/restore")).status).toBe(409);

  expect((await act("root", "DELETE", "/v1/agents/ann/bot", { confirm: "bot" })).status).toBe(204);
  expect(parseIndex(await (await m.get("/v1/index")).json()).revoked[0]!.reason).toBe("deleted by an admin");
  const annId = (m.db.query("SELECT id FROM users WHERE handle = 'ann'").get() as { id: number }).id;
  const later = Date.now() + 31 * 86_400_000;
  expect(slugState(m.db, annId, "bot", Date.now())).toBe("reserved");
  expect(slugState(m.db, annId, "bot", later)).toBe("free");
  expect(m.db.query("SELECT slug FROM agents WHERE slug LIKE '%~%'").all()).toEqual([{ slug: expect.stringMatching(/^bot~\d+$/) }]);
});
