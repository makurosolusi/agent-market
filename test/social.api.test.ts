import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { issueToken } from "../src/auth/api.token.ts";
import { writeLimits } from "../src/auth/write.limit.ts";
import { getUserByHandle, recordDownload, recordHire, setRole, setShowHiresPublic } from "../src/db/index.ts";
import { startPruneJob } from "../src/jobs/downloads.prune.ts";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";
import { user } from "./db.fixture.ts";
import { GOOD } from "./publish.sample.ts";

let m: Market;
let tok: Record<string, string>;
const A = "/v1/agents/acme/demo";

async function boot(limits?: ReturnType<typeof writeLimits>) {
  m = await startMarket(limits ? { limits } : {});
  await listedAgent(m.db, m.signer, "acme", "demo", "body");
  tok = {};
  for (const h of ["rita", "sam", "mod"]) tok[h] = issueToken(m.store, user(m.db, h).id, "t", ["publish"], Date.now()).token;
  tok.acme = issueToken(m.store, getUserByHandle(m.db, "acme")!.id, "t", ["publish"], Date.now()).token;
  setRole(m.db, getUserByHandle(m.db, "mod")!.id, "moderator");
}
beforeEach(() => boot());
afterEach(() => m.stop());

const send = (method: string, path: string, who: string | null, body?: unknown) =>
  m.get(path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${tok[who]}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

describe("reviews", () => {
  test("one per user: second PUT edits, rating average follows; own agent refused; bad rating 400", async () => {
    expect((await send("PUT", `${A}/review`, "rita", { rating: 5, body: "great" })).status).toBe(200);
    const r2 = await send("PUT", `${A}/review`, "rita", { rating: 3, body: "ok" });
    expect(await r2.json()).toEqual({ rating: { average: 3, count: 1 } });
    await send("PUT", `${A}/review`, "sam", { rating: 5 });
    const list = await (await m.get(`${A}/reviews`)).json();
    expect(list.items).toHaveLength(2);
    expect(list.items.find((r: { author: { handle: string } }) => r.author.handle === "rita")).toMatchObject({ rating: 3, body: "ok", id: expect.any(String) });
    expect((await send("PUT", `${A}/review`, "acme", { rating: 5 })).status).toBe(403);
    expect((await send("PUT", `${A}/review`, "rita", { rating: 9 })).status).toBe(400);
    expect((await send("PUT", `${A}/review`, null, { rating: 5 })).status).toBe(403); // no Origin, no token: CSRF guard first
    const anon = await m.get(`${A}/review`, { method: "PUT", headers: { origin: "https://market.test", "content-type": "application/json" }, body: "{}" });
    expect(anon.status).toBe(401);
  });
});

describe("comments", () => {
  test("create, edit own only, moderator hide removes it from the list", async () => {
    const c = await (await send("POST", `${A}/comments`, "rita", { body: "hello" })).json();
    const reply = await send("POST", `${A}/comments`, "sam", { body: "re", parentId: c.id });
    expect(reply.status).toBe(201);
    expect((await send("PATCH", `/v1/comments/${c.id}`, "sam", { body: "hijack" })).status).toBe(404);
    expect((await send("PATCH", `/v1/comments/${c.id}`, "rita", { body: "edited" })).status).toBe(204);
    expect((await send("POST", `/v1/comments/${c.id}/hide`, "rita")).status).toBe(403);
    expect((await send("POST", `/v1/comments/${c.id}/hide`, "mod", { reason: "spam" })).status).toBe(204);
    const list = await (await m.get(`${A}/comments`)).json();
    expect(list.items.map((x: { body: string }) => x.body)).toEqual(["re"]);
    expect(list.items[0].parentId).toBe(c.id);
    const log = m.db.query("SELECT action, reason FROM moderation_log WHERE action = 'hide-comment'").get();
    expect(log).toEqual({ action: "hide-comment", reason: "spam" });
  });
});

describe("reports", () => {
  test("agent report is stored; duplicate is a no-op; unknown target 404; bad reason 400", async () => {
    expect((await send("POST", "/v1/reports", "rita", { kind: "agent", target: "acme/demo", reason: "spam", note: "x" })).status).toBe(201);
    await send("POST", "/v1/reports", "rita", { kind: "agent", target: "acme/demo", reason: "spam" });
    expect((m.db.query("SELECT count(*) AS n FROM reports").get() as { n: number }).n).toBe(1);
    const c = await (await send("POST", `${A}/comments`, "sam", { body: "bad" })).json();
    expect((await send("POST", "/v1/reports", "rita", { kind: "comment", target: c.id, reason: "other" })).status).toBe(201);
    expect((await send("POST", "/v1/reports", "rita", { kind: "version", target: "acme/demo@1.0.0", reason: "malicious" })).status).toBe(201);
    expect((await send("POST", "/v1/reports", "rita", { kind: "agent", target: "acme/nope", reason: "spam" })).status).toBe(404);
    expect((await send("POST", "/v1/reports", "rita", { kind: "agent", target: "acme/demo", reason: "dislike" })).status).toBe(400);
  });
});

describe("hirers, downloads, authors", () => {
  test("hirers lists only opted-in users", async () => {
    const a = m.db.query("SELECT id FROM agents WHERE slug = 'demo'").get() as { id: number };
    for (const h of ["rita", "sam"]) recordHire(m.db, { userId: getUserByHandle(m.db, h)!.id, agentId: a.id, version: "1.0.0" });
    setShowHiresPublic(m.db, getUserByHandle(m.db, "rita")!.id, true);
    const body = await (await m.get(`${A}/hirers`)).json();
    expect(body.items.map((h: { handle: string }) => h.handle)).toEqual(["rita"]);
  });

  test("downloads: 30 zero-filled daily points ending today", async () => {
    const a = m.db.query("SELECT id FROM agents WHERE slug = 'demo'").get() as { id: number };
    recordDownload(m.db, { agentId: a.id, version: "1.0.0", installId: "i-1" });
    const s = await (await m.get(`${A}/downloads`)).json();
    expect(s.daily).toHaveLength(30);
    expect(s.daily.at(-1)).toEqual({ day: new Date().toISOString().slice(0, 10), installs: 1 });
    expect(s.daily[0].installs).toBe(0);
    expect(s.total).toBe(1);
  });

  test("author page lists profile and listed agents; unknown author 404", async () => {
    const p = await (await m.get("/v1/authors/acme")).json();
    expect(p).toMatchObject({ handle: "acme", verified: false });
    expect(p.agents.items.map((x: { id: string }) => x.id)).toEqual(["acme/demo"]);
    expect((await m.get("/v1/authors/ghost")).status).toBe(404);
  });

  test("prune job deletes dedupe rows older than 30 days", () => {
    m.db.query("INSERT INTO download_seen (day, agent_id, version, install_hash) VALUES ('2020-01-01', 1, '1.0.0', 'h')").run();
    startPruneJob(m.db)();
    expect(m.db.query("SELECT count(*) AS n FROM download_seen").get()).toEqual({ n: 0 });
  });
});

describe("rate limits and routing", () => {
  test("429 with message after the cap; other users unaffected", async () => {
    m.stop();
    await boot(writeLimits({ comment: 2 }));
    for (let i = 0; i < 2; i++) expect((await send("POST", `${A}/comments`, "rita", { body: `c${i}` })).status).toBe(201);
    const r = await send("POST", `${A}/comments`, "rita", { body: "c3" });
    expect(r.status).toBe(429);
    expect((await r.json()).error.message).toContain("at most 2 comment");
    expect(r.headers.get("retry-after")).toBeTruthy();
    expect((await send("POST", `${A}/comments`, "sam", { body: "fine" })).status).toBe(201);
  });

  test("publish cap applies to listing creation", async () => {
    m.stop();
    await boot(writeLimits({ publish: 1 }));
    const mk = (slug: string) => send("POST", "/v1/agents", "rita", { slug, title: "T", summary: "S", category: "review", tags: [], license: "MIT" });
    expect((await mk("one")).status).toBe(201);
    expect((await mk("two")).status).toBe(429);
  });

  test("router reaches publish and admin handlers", async () => {
    const lint = await send("POST", "/v1/publish/lint", "rita", { agentMd: GOOD });
    expect(lint.status).toBe(200);
    expect(await lint.json()).toHaveProperty("issues");
    expect((await send("GET", "/v1/admin/queue", "rita")).status).toBe(403);
    expect((await send("GET", "/v1/admin/queue", "mod")).status).toBe(200);
    expect((await send("GET", "/v1/admin/queue", null)).status).toBe(401);
    expect((await send("DELETE", "/v1/index", "rita")).status).toBe(405);
  });
});
