import { afterAll, beforeAll, expect, test } from "bun:test";
import { parseAgentDetail, parseAgentList, parseError, parseIndex, parseSignedManifest, parseWellKnown } from "../src/contract/contract.validate.ts";
import { checkAgentFile, sha256Hex, verifyIndexSignature, verifyManifestSignature } from "../src/contract/contract.signature.ts";
import { yankVersion } from "../src/db/index.ts";
import { issueToken } from "../src/auth/api.token.ts";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";

let m: Market;
const BODY = "---\nname: demo\ntools: Read, Grep\n---\nCafé ☕ review the diff.\n";
let pub: string;

beforeAll(async () => {
  m = await startMarket();
  pub = m.signer.chain.at(-1)!.publicKey;
  await listedAgent(m.db, m.signer, "acme", "demo", BODY, "1.0.0", { homepage: "https://example.com" });
  await listedAgent(m.db, m.signer, "acme", "other", "other body", "2.0.0", { category: "docs", tags: ["docs"] });
});
afterAll(() => m.stop());

test("well-known matches the contract and carries the public key", async () => {
  const r = await m.get("/.well-known/agent-market.json");
  expect(r.status).toBe(200);
  const wk = parseWellKnown(await r.json());
  expect(wk.signingKeys[0]!.publicKey).toBe(pub);
  expect(wk.revokedUrl).toBe("/v1/index");
});

test("list parses, filters, sorts, and caps limit at 50 with a cursor", async () => {
  const all = parseAgentList(await (await m.get("/v1/agents")).json());
  expect(all.items.map((i) => i.id).sort()).toEqual(["acme/demo", "acme/other"]);
  expect(all.items[0]!.rating).toEqual({ average: null, count: 0 });
  expect(parseAgentList(await (await m.get("/v1/agents?category=docs")).json()).items.map((i) => i.id)).toEqual(["acme/other"]);
  expect(parseAgentList(await (await m.get("/v1/agents?q=demo")).json()).items.map((i) => i.id)).toEqual(["acme/demo"]);
  expect(parseAgentList(await (await m.get("/v1/agents?tag=react&type=worker")).json()).items).toHaveLength(1);
  expect(parseAgentList(await (await m.get("/v1/agents?type=job")).json()).items).toHaveLength(0);
  const p1 = parseAgentList(await (await m.get("/v1/agents?limit=1&sort=updated")).json());
  expect(p1.items).toHaveLength(1);
  expect(p1.nextCursor).toBeTruthy();
  const p2 = parseAgentList(await (await m.get(`/v1/agents?limit=1&sort=updated&cursor=${p1.nextCursor}`)).json());
  expect(p2.items[0]!.id).not.toBe(p1.items[0]!.id);
  expect(p2.nextCursor).toBeNull();
  expect(parseAgentList(await (await m.get("/v1/agents?limit=9999")).json()).items.length).toBeLessThanOrEqual(50);
});

test("cap of 50 with cursor holds on a long list", async () => {
  for (let i = 0; i < 52; i++) await listedAgent(m.db, m.signer, "bulk", `agent-${i}`, `b${i}`);
  const p = parseAgentList(await (await m.get("/v1/agents?limit=500")).json());
  expect(p.items).toHaveLength(50);
  expect(p.nextCursor).toBeTruthy();
});

test("detail parses with versions and requires", async () => {
  const d = parseAgentDetail(await (await m.get("/v1/agents/acme/demo")).json());
  expect(d.id).toBe("acme/demo");
  expect(d.homepage).toBe("https://example.com");
  expect(d.requires.claudeCode).toBe(">=2.1.0");
  expect(d.versions.map((v) => v.version)).toEqual(["1.0.0", "0.0.2", "0.0.1", "0.0.0"]);
  expect(d.versions[0]!.changelog).toBe("notes 1.0.0");
  const paged = parseAgentDetail(await (await m.get("/v1/agents/acme/demo?versionsLimit=1")).json());
  expect(paged.versions).toHaveLength(1);
  expect(paged.versionsCursor).toBeTruthy();
});

test("manifest returns the stored signature, which verifies with the public key; a one-byte change fails", async () => {
  const man = parseSignedManifest(await (await m.get("/v1/agents/acme/demo/versions/1.0.0")).json());
  expect(man.sha256).toBe(sha256Hex(Buffer.from(BODY)));
  expect(await verifyManifestSignature(man, pub)).toBe(true);
  expect(await verifyManifestSignature({ ...man, size: man.size + 1 }, pub)).toBe(false);
});

test("file returns the exact bytes, immutable headers, and counts one install per install id per day", async () => {
  const r = await m.get("/v1/agents/acme/demo/versions/1.0.0/file", { headers: { "x-install-id": "inst-1" } });
  expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  const bytes = new Uint8Array(await r.arrayBuffer());
  expect(Buffer.from(bytes).toString("utf8")).toBe(BODY);
  const man = parseSignedManifest(await (await m.get("/v1/agents/acme/demo/versions/1.0.0")).json());
  expect(checkAgentFile(man, bytes)).toEqual({ ok: true });
  await m.get("/v1/agents/acme/demo/versions/1.0.0/file", { headers: { "x-install-id": "inst-1" } });
  await m.get("/v1/agents/acme/demo/versions/1.0.0/file", { headers: { "x-install-id": "inst-2" } });
  const row = m.db.query("SELECT installs, fetches FROM downloads_daily WHERE version = '1.0.0' AND agent_id = (SELECT id FROM agents WHERE slug = 'demo')").get() as { installs: number; fetches: number };
  expect(row).toEqual({ installs: 2, fetches: 3 });
  const d = parseAgentDetail(await (await m.get("/v1/agents/acme/demo")).json());
  expect(d.downloads).toBe(2);
  expect((await m.get("/v1/agents/acme/demo/versions/1.0.0/file", { headers: { "x-install-id": "has space" } })).status).toBe(400);
});

test("a download with an API token records the hire; HEAD and 304 do not count", async () => {
  const u = m.store.upsertUser({ githubId: 9001, handle: "hirer", displayName: "H", avatarUrl: null });
  const { token } = issueToken(m.store, u.id, "cli", ["read-private"], Date.now());
  const url = "/v1/agents/acme/other/versions/2.0.0/file";
  const r = await m.get(url, { headers: { authorization: `Bearer ${token}` } });
  expect(r.status).toBe(200);
  expect(m.db.query("SELECT count(*) AS n FROM hires WHERE user_id = ?").get(u.id)).toEqual({ n: 1 });
  const before = m.db.query("SELECT sum(fetches) AS n FROM downloads_daily").get() as { n: number };
  await m.get(url, { method: "HEAD" });
  const cond = await m.get(url, { headers: { "if-none-match": r.headers.get("etag")! } });
  expect(cond.status).toBe(304);
  expect(m.db.query("SELECT sum(fetches) AS n FROM downloads_daily").get()).toEqual(before);
});

test("index is signed, verifies, and a yanked version appears in revoked", async () => {
  const before = parseIndex(await (await m.get("/v1/index")).json());
  expect(before.revoked).toEqual([]);
  expect(before.changed.map((c) => c.id)).toContain("acme/demo");
  expect(await verifyIndexSignature(before, pub)).toBe(true);
  const a = m.db.query("SELECT id, author_id FROM agents WHERE slug = 'demo'").get() as { id: number; author_id: number };
  yankVersion(m.db, { agentId: a.id, version: "1.0.0", actorId: a.author_id, reason: "bad prompt" });
  const ix = parseIndex(await (await m.get("/v1/index")).json());
  expect(ix.revoked).toEqual([expect.objectContaining({ id: "acme/demo", version: "1.0.0", reason: "bad prompt" })]);
  expect(await verifyIndexSignature(ix, pub)).toBe(true);
  expect(await verifyIndexSignature({ ...ix, revoked: [] }, pub)).toBe(false);
  const delta = parseIndex(await (await m.get(`/v1/index?since=${ix.etag}`)).json());
  expect(delta.changed).toEqual([]);
  expect(delta.revoked).toHaveLength(1); // revocations are never filtered by since
  // a yanked version is still downloadable and shows as yanked in the detail
  expect((await m.get("/v1/agents/acme/demo/versions/1.0.0/file")).status).toBe(200);
  const d = parseAgentDetail(await (await m.get("/v1/agents/acme/demo")).json());
  expect(d.versions[0]!.yanked?.reason).toBe("bad prompt");
});

test("ETag round-trips to 304 on JSON endpoints", async () => {
  const r = await m.get("/v1/agents");
  const r2 = await m.get("/v1/agents", { headers: { "if-none-match": r.headers.get("etag")! } });
  expect(r2.status).toBe(304);
});

test("404 and 400 use the contract error shape", async () => {
  for (const path of ["/v1/agents/acme/missing", "/v1/agents/acme/demo/versions/9.9.9", "/v1/agents/acme/demo/versions/9.9.9/file", "/v1/nope", "/v1/agents/Bad_Handle/x"]) {
    const r = await m.get(path);
    expect(r.status).toBe(404);
    expect(parseError(await r.json()).error.code).toBe("not_found");
  }
  for (const [path, field] of [["/v1/agents?sort=hot", "sort"], ["/v1/agents?limit=abc", "limit"], ["/v1/agents?cursor=!!", "cursor"], ["/v1/agents/acme/demo/versions/not-semver", undefined]] as const) {
    const r = await m.get(path);
    const e = parseError(await r.json());
    if (field) { expect(r.status).toBe(400); expect(e.error.field).toBe(field); } else expect(r.status).toBe(404);
  }
  const r = await m.get("/v1/agents", { method: "POST" });
  expect(r.status).toBe(405);
  expect(parseError(await r.json()).error.code).toBe("method_not_allowed");
});

test("agents that are not listed are invisible; unlisted ones keep serving their versions", async () => {
  const { agent } = await listedAgent(m.db, m.signer, "ghost", "hidden", "g");
  m.db.query("UPDATE agents SET status = 'draft' WHERE id = ?").run(agent.id);
  expect((await m.get("/v1/agents/ghost/hidden")).status).toBe(404);
  m.db.query("UPDATE agents SET status = 'unlisted' WHERE id = ?").run(agent.id);
  expect((await m.get("/v1/agents/ghost/hidden")).status).toBe(404);
  expect((await m.get("/v1/agents/ghost/hidden/versions/1.0.0/file")).status).toBe(200);
});
