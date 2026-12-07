import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { handlePage, type SeoDeps } from "../src/seo/seo.handler.ts";
import { listedAgent } from "./api.fixture.ts";
import { pack, packWorld, type PackWorld } from "./packs.fixture.ts";

const ORIGIN = "https://market.test"; // test-only
const SHELL = "<!doctype html><html><head><title>agent-market</title></head><body><div id=root></div></body></html>";
const EVIL = "<script>alert(1)</script>";

let w: PackWorld;
let d: SeoDeps;
const page = async (path: string) => { const r = await handlePage(new Request(`${ORIGIN}${path}`), d); return { r, html: await r.text() }; };
const root = (html: string) => /<div id=root>(.*)<\/div><\/body>/s.exec(html)![1]!;
const robots = (html: string) => new RegExp('<meta name="robots" content="([^"]*)"').exec(html)?.[1];

beforeAll(async () => {
  w = await packWorld();
  d = { db: w.m.db, env: { PUBLIC_ORIGIN: ORIGIN, MARKET_NAME: "Test Market" }, iconsDir: join(mkdtempSync(join(tmpdir(), "seo-fallback-")), "icons"), shell: async () => SHELL, ogLimiter: tokenBucket(1000, 60_000), ipSalt: () => "salt" };
  await listedAgent(w.m.db, w.m.signer, "dana", "evil", "body", "1.0.0", { title: EVIL, summary: `${EVIL} summary` });
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug: "live", name: EVIL }))).status).toBe(201);
});
afterAll(() => w.m.stop());

describe("body fallback", () => {
  test("home: h1, text and links to bots", async () => {
    const { r, html } = await page("/");
    const body = root(html);
    expect(r.status).toBe(200);
    expect(body).toContain("<h1>Test Market</h1>");
    expect(body).toContain('<a href="/market/dana/evil">');
    expect(body).toContain('<a href="/divisions">');
    expect(body).toContain("catalogue of Claude Code subagents");
  });

  test("bot: facts and links, escaped", async () => {
    const { r, html } = await page("/market/dana/evil");
    const body = root(html);
    expect(r.status).toBe(200);
    expect(robots(html)).toContain("index");
    expect(body).toContain("<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>");
    expect(body).toContain('<a href="/market">');
    expect(body).toContain('<a href="/market?q=dana">@dana</a>');
    expect(body).toContain("1.0.0");
    expect(html).not.toContain("<script>alert(1)");
  });

  test("division: facts and links, escaped", async () => {
    const { r, html } = await page("/divisions/ann/live");
    const body = root(html);
    expect(r.status).toBe(200);
    expect(body).toContain("<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>");
    expect(body).toContain('<a href="/divisions">');
    expect(body).toContain("<dt>Members</dt><dd>2 bots</dd>");
    expect(html).not.toContain("<script>alert(1)");
  });

  test("about: h1 and nav", async () => {
    const body = root((await page("/about")).html);
    expect(body).toContain("<h1>About</h1>");
    expect(body).toContain('<a href="/market">');
  });
});

describe("404 and noindex", () => {
  test("unknown route, bot and division: 404 with the shell, noindex and a not-found fallback", async () => {
    for (const p of ["/zz-made-up", "/market/dana/does-not-exist", "/divisions/ann/does-not-exist", "/market/dana"]) {
      const { r, html } = await page(p);
      expect(r.status).toBe(404);
      expect(robots(html)).toBe("noindex,nofollow");
      expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(root(html)).toContain("<h1>Page not found</h1>");
    }
  });

  test("missing files are a plain 404, not the shell", async () => {
    for (const p of ["/llms.txt", "/sw.js"]) {
      const { r, html } = await page(p);
      expect(r.status).toBe(404);
      expect(html).not.toContain("<div id=root>");
    }
  });

  test("app areas stay 200 with noindex", async () => {
    for (const p of ["/build", "/login", "/profile", "/admin", "/setup", "/dev"]) {
      const { r, html } = await page(p);
      expect(r.status).toBe(200);
      expect(robots(html)).toBe("noindex,nofollow");
    }
  });
});
