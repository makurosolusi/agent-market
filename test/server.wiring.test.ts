import { setSettings } from "../src/settings/settings.store.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { issueToken } from "../src/auth/api.token.ts";
import { loadBuilderConfig } from "../src/builder/builder.limits.ts";
import { sha256Hex } from "../src/contract/contract.signature.ts";
import { generateKey, KEY_FILE_ENV } from "../src/signing/key.store.ts";
import { ORIGIN, startMarket, type Market } from "./api.fixture.ts";
import { recordHire } from "../src/db/index.ts";

// test-only PNG: 64x64 RGB, IHDR + IDAT + IEND
const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)) >>> 0);
  return out;
};
const png = (): Uint8Array => {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 64); v.setUint32(4, 64);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(new Uint8Array((64 * 3 + 1) * 64))), chunk("IEND", new Uint8Array()),
  ]));
};

describe("builder + icons through createApp", () => {
  let m: Market;
  let auth: Record<string, string>;
  beforeAll(async () => {
    const draft = { name: "x-agent", description: "Use when testing. Not for production use at all.", prompt: "# Role\nr\n## Steps\ns\n## Output format\no\n## Limits\nl", tools: [{ name: "Read", reason: "r" }], category: "review", tags: [], icon: { name: "bug", color: "teal" } };
    m = await startMarket({
      builder: loadBuilderConfig({ ANTHROPIC_API_KEY: "sk-test" }),
      builderFetch: async () => Response.json({ content: [{ type: "tool_use", name: "submit_draft", input: draft }], usage: { input_tokens: 10, output_tokens: 10 } }),
      iconsDir: join(mkdtempSync(join(tmpdir(), "market-icons-")), "icons"),
    });
    setSettings(m.db, { REQUIRE_REVIEW: "on" });
    const u = m.store.upsertUser({ githubId: 501, handle: "dana", displayName: "dana", avatarUrl: null });
    auth = { authorization: `Bearer ${issueToken(m.store, u.id, "t", ["publish"], Date.now()).token}` };
  });
  afterAll(() => m.stop());

  test("POST /v1/builder/draft reaches the handler (needs auth, then answers a draft)", async () => {
    const body = JSON.stringify({ goal: "reviews pull requests for tests" });
    expect((await m.get("/v1/builder/draft", { method: "POST", body, headers: { origin: ORIGIN } })).status).toBe(401);
    const r = await m.get("/v1/builder/draft", { method: "POST", body, headers: auth });
    expect(r.status).toBe(200);
    expect((await r.json()).draft.agentMd).toContain("name: x-agent");
  });

  test("GET /v1/me/agents lists the author's unlisted agents with versions; needs sign-in", async () => {
    expect((await m.get("/v1/me/agents", { headers: { origin: ORIGIN } })).status).toBe(401);
    const json = { ...auth, "content-type": "application/json" };
    const made = await m.get("/v1/agents", { method: "POST", headers: json, body: JSON.stringify({ slug: "mine", title: "Mine", summary: "s", category: "review", license: "MIT" }) });
    expect(made.status).toBe(201);
    const md = "---\nname: mine\ndescription: Use when testing wiring of the author page. Not for anything else here.\ntools: Read\n---\n# Role\nr\n## Steps\ns\n## Output format\no\n## Limits\nl\n";
    expect((await m.get("/v1/agents/dana/mine/versions", { method: "POST", headers: json, body: JSON.stringify({ agentMd: md, version: "1.0.0", meta: { license: "MIT" } }) })).status).toBe(202);
    const mine = await (await m.get("/v1/me/agents", { headers: auth })).json();
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]).toMatchObject({ id: "dana/mine", status: "review", versions: [{ version: "1.0.0", yanked: null, review: "pending" }] });
    // Profile table fields: icon, rating (null average while unrated) and how many accounts hired it.
    const agentId = (m.db.query("SELECT id FROM agents WHERE slug = 'mine'").get() as { id: number }).id;
    const hirer = m.store.upsertUser({ githubId: 502, handle: "hirer", displayName: "h", avatarUrl: null });
    recordHire(m.db, { userId: hirer.id, agentId, version: "1.0.0" });
    const again = await (await m.get("/v1/me/agents", { headers: auth })).json();
    expect(again.items[0]).toMatchObject({ rating: { average: null, count: 0 }, hires: 1 });
    expect(again.items[0].icon.kind).toBeString();
  });

  test("GET /v1/me/agents/{a}/{s}: the owner reads an in-review bot (public API hides it); others are refused; no download is counted", async () => {
    const other = m.store.upsertUser({ githubId: 502, handle: "eve", displayName: "eve", avatarUrl: null });
    const eve = { authorization: `Bearer ${issueToken(m.store, other.id, "t", ["publish"], Date.now()).token}` };
    expect((await m.get("/v1/agents/dana/mine")).status).toBe(404);
    expect((await m.get("/v1/me/agents/dana/mine", { headers: { origin: ORIGIN } })).status).toBe(401);
    const r = await m.get("/v1/me/agents/dana/mine", { headers: auth });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ review: "pending", agent: { id: "dana/mine", latestVersion: "1.0.0" } });
    expect(j.agentMd).toContain("name: mine");
    expect((await m.get("/v1/me/agents/dana/mine", { headers: eve })).status).toBe(403);
    expect((await m.get("/v1/me/agents/dana/nope", { headers: auth })).status).toBe(404);
    const mine = await (await m.get("/v1/me/agents", { headers: auth })).json();
    expect(mine.items[0].downloads).toBe(0);
  });

  test("POST /v1/icons stores a sanitised PNG and GET /assets/icons/<sha>.png serves it", async () => {
    const up = await m.get("/v1/icons", { method: "POST", headers: { ...auth, "content-type": "image/png" }, body: png() as BodyInit });
    expect(up.status).toBe(201);
    const j = await up.json();
    expect(j.iconKind).toBe("png");
    const got = await m.get(j.url);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(sha256Hex(new Uint8Array(await got.arrayBuffer()))).toBe(j.sha256);
    expect((await m.get(`/assets/icons/${"0".repeat(64)}.png`)).status).toBe(404);
  });
});

describe("src/server.ts route table", () => {
  let proc: ReturnType<typeof Bun.spawn>;
  let base = "";
  const SHA = "b".repeat(64);
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "market-server-"));
    await generateKey(join(dir, "key.json"), "wire-test");
    mkdirSync(join(dir, "icons"));
    await Bun.write(join(dir, "icons", `${SHA}.png`), png());
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    base = `http://localhost:${port}`;
    proc = Bun.spawn(["bun", join(import.meta.dir, "../src/server.ts")], {
      env: { PATH: Bun.env.PATH, NODE_ENV: "production", PORT: String(port), MARKET_DB_PATH: join(dir, "market.db"), [KEY_FILE_ENV]: join(dir, "key.json"), PUBLIC_ORIGIN: ORIGIN, GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "sec" },
      stdout: "ignore", stderr: "ignore",
    });
    for (let i = 0; i < 40; i++) {
      if (await fetch(`${base}/v1/index`).then((r) => r.ok, () => false)) return;
      await Bun.sleep(100);
    }
    throw new Error("server.ts did not start");
  });
  afterAll(() => proc.kill());

  test("icon file route, builder route and icon upload route are mounted", async () => {
    const icon = await fetch(`${base}/assets/icons/${SHA}.png`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/png");
    const h = { method: "POST", headers: { origin: ORIGIN }, body: "{}" };
    expect((await fetch(`${base}/v1/builder/draft`, h)).status).toBe(401); // handler reached; sign-in required
    expect((await fetch(`${base}/v1/icons`, h)).status).toBe(401);
  });

  test("every page path serves the app's HTML (unknown ones with a 404 status); API paths keep answering JSON", async () => {
    const pages = ["/", "/market", "/market/acme/code-reviewer", "/build", "/profile", "/profile/bots", "/admin", "/admin/settings", "/dev/users", "/bots", "/faces", "/about", "/login?next=%2Fbuild", "/setup", "/no-such-page"];
    for (const p of pages) {
      const r = await fetch(`${base}${p}`, { redirect: "manual" });
      const status = p === "/market/acme/code-reviewer" || p === "/no-such-page" ? 404 : 200; // unknown bot / unknown route
      expect([p, r.status, r.headers.get("content-type")?.split(";")[0]]).toEqual([p, status, "text/html"]);
      expect(await r.text()).toContain('<div id="root">');
    }
    const api = await fetch(`${base}/v1/agents`);
    expect(api.headers.get("content-type")).toContain("application/json");
    expect((await fetch(`${base}/v1/no-such-route`)).status).toBe(404);
  });
});
