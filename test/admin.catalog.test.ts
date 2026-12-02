import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { parseAgentList } from "../src/contract/contract.validate.ts";
import { getAgent, setAgentStatus, setRole } from "../src/db/index.ts";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";

let m: Market;
const tok: Record<string, string> = {};

beforeEach(async () => {
  m = await startMarket();
  await listedAgent(m.db, m.signer, "acme", "one", "body one");
  await listedAgent(m.db, m.signer, "acme", "two", "body two");
  for (const [h, role] of [["boss", "super_admin"], ["adm", "admin"], ["joe", "user"]] as const) {
    const u = user(m.db, h);
    setRole(m.db, u.id, role);
    tok[h] = issueToken(m.store, u.id, "t", ["publish"], Date.now()).token;
  }
});
afterEach(() => m.stop());

const send = (who: string, method: string, path: string, body?: unknown) =>
  m.get(path, { method, headers: { authorization: `Bearer ${tok[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

describe("role checks on /v1/admin/*", () => {
  test("a plain user gets 403 on every admin route; admin and super_admin get through", async () => {
    for (const [method, path, body] of [
      ["GET", "/v1/admin/queue"], ["GET", "/v1/admin/reports"], ["GET", "/v1/admin/moderation-log"], ["GET", "/v1/admin/categories"],
      ["PUT", "/v1/admin/categories/ai", { label: "AI" }], ["PUT", "/v1/admin/featured", { ids: [] }],
    ] as const) {
      expect([path, (await send("joe", method, path, body)).status]).toEqual([path, 403]);
      for (const who of ["adm", "boss"]) expect([who, path, (await send(who, method, path, body)).status < 300]).toEqual([who, path, true]);
    }
  });
});

describe("GET /v1/categories", () => {
  test("seeded list in order with bot faces, shape {items:[{slug,label,botIcon}]}", async () => {
    const body = await (await m.get("/v1/categories")).json();
    expect(body.items[0]).toEqual({ slug: "review", label: "Review", botIcon: "reviewer" });
    expect(body.items.map((c: { slug: string }) => c.slug)).toEqual(["review", "testing", "docs", "security", "refactoring", "devops"]);
  });
  test("admin adds, relabels, reorders and hides; hidden ones leave the public list", async () => {
    expect((await send("adm", "PUT", "/v1/admin/categories/ai", { label: "AI tools", botIcon: "wizard", sort: 1 })).status).toBe(204);
    expect((await send("adm", "PUT", "/v1/admin/categories/docs", { label: "Docs", hidden: true })).status).toBe(204);
    const pub = (await (await m.get("/v1/categories")).json()).items;
    expect(pub[0]).toEqual({ slug: "ai", label: "AI tools", botIcon: "wizard" });
    expect(pub.map((c: { slug: string }) => c.slug)).not.toContain("docs");
    const all = (await (await send("adm", "GET", "/v1/admin/categories")).json()).items;
    expect(all.find((c: { slug: string }) => c.slug === "docs")).toMatchObject({ hidden: true, sort: 30 });
    expect((await send("adm", "PUT", "/v1/admin/categories/docs", { label: "Docs", hidden: false })).status).toBe(204);
    expect((await (await m.get("/v1/categories")).json()).items.map((c: { slug: string }) => c.slug)).toContain("docs");
  });
  test("bad input is refused naming the field", async () => {
    for (const [path, body, field] of [["/v1/admin/categories/Bad_Slug", { label: "x" }, "slug"], ["/v1/admin/categories/ok", { label: "" }, "label"], ["/v1/admin/categories/ok", { label: "x", botIcon: "nope" }, "botIcon"]] as const) {
      const r = await send("adm", "PUT", path, body);
      expect([r.status, (await r.json()).error.field]).toEqual([400, field]);
    }
  });
});

describe("GET /v1/featured", () => {
  test("empty by default; admin sets the order; items parse as AgentSummary; unlisted agents drop out", async () => {
    expect(await (await m.get("/v1/featured")).json()).toEqual({ items: [] });
    expect((await send("adm", "PUT", "/v1/admin/featured", { ids: ["acme/two", "acme/one"] })).status).toBe(200);
    const body = await (await m.get("/v1/featured")).json();
    expect(parseAgentList({ items: body.items, nextCursor: null }).items.map((a) => a.id)).toEqual(["acme/two", "acme/one"]);
    setAgentStatus(m.db, getAgent(m.db, "acme", "two")!.id, "unlisted");
    expect((await (await m.get("/v1/featured")).json()).items.map((a: { id: string }) => a.id)).toEqual(["acme/one"]);
  });
  test("unknown or unlisted ids are refused and the list is unchanged", async () => {
    await send("adm", "PUT", "/v1/admin/featured", { ids: ["acme/one"] });
    expect((await send("adm", "PUT", "/v1/admin/featured", { ids: ["acme/one", "acme/none"] })).status).toBe(404);
    expect((await send("adm", "PUT", "/v1/admin/featured", { ids: "acme/one" })).status).toBe(400);
    expect((await (await m.get("/v1/featured")).json()).items).toHaveLength(1);
  });
});
