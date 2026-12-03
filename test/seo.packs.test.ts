import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tokenBucket } from "../src/auth/rate.limit.ts";
import { setPackStatus } from "../src/db/index.ts";
import { handlePage, handleSeoFile, type SeoDeps } from "../src/seo/seo.handler.ts";
import { pack, packWorld, yank, type PackWorld } from "./packs.fixture.ts";

const ORIGIN = "https://market.test"; // test-only
const SHELL = "<!doctype html><html><head><title>agent-market</title></head><body><div id=root></div></body></html>";

let w: PackWorld;
let d: SeoDeps;
const page = async (path: string) => (await handlePage(new Request(`${ORIGIN}${path}`), d)).text();
const file = (path: string) => handleSeoFile(new Request(`${ORIGIN}${path}`), d);
const tag = (html: string, attr: string) => new RegExp(`<meta (?:property|name)="${attr}" content="([^"]*)"`).exec(html)?.[1];
const publish = async (slug: string, members = [{ id: "ann/a1", version: "1.0.0" }, { id: "bob/other", version: "1.0.0" }]) =>
  expect((await w.call("ann", "POST", "/v1/packs", pack({ slug, name: `Team ${slug}`, members }))).status).toBe(201);

beforeAll(async () => {
  w = await packWorld();
  d = { db: w.m.db, env: { PUBLIC_ORIGIN: ORIGIN, MARKET_NAME: "Test Market" }, iconsDir: join(mkdtempSync(join(tmpdir(), "seo-packs-")), "icons"), shell: async () => SHELL, ogLimiter: tokenBucket(1000, 60_000), ipSalt: () => "salt" };
  await publish("live");
  await publish("quiet");
  await publish("gone", [{ id: "ann/a3", version: "1.0.0" }]);
  setPackStatus(w.m.db, (w.m.db.query("SELECT id FROM packs WHERE slug = 'quiet'").get() as { id: number }).id, "unlisted");
  await yank(w.m, "a3");
});
afterAll(() => w.m.stop());

describe("division pages", () => {
  test("listed pack: title, purpose, canonical, own image and JSON-LD", async () => {
    const html = await page("/divisions/ann/live");
    expect(html).toContain("<title>Team live by @ann · Test Market</title>");
    expect(tag(html, "description")).toBe("Reviews and tests pull requests");
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/divisions/ann/live">`);
    expect(tag(html, "robots")).toBe("index,follow,max-image-preview:large");
    expect(tag(html, "og:image")).toMatch(new RegExp(`^${ORIGIN}/og/divisions/ann/live\\.png\\?v=[0-9a-f]{12}$`));
    expect(html).toContain('"@type":"CreativeWork"');
  });

  test("list page is indexable; unlisted, withdrawn and unknown packs are noindex with no preview", async () => {
    expect(tag(await page("/divisions"), "robots")).toContain("index,follow");
    for (const p of ["/divisions/ann/quiet", "/divisions/ann/gone", "/divisions/ann/none", "/divisions/%E0%A4%A/x"]) {
      const html = await page(p);
      expect(tag(html, "robots")).toBe("noindex,nofollow");
      expect(html).not.toContain("og:image");
      expect(html).not.toContain("application/ld+json");
    }
  });
});

describe("division image and sitemap", () => {
  test("image is a 1200x630 PNG, immutable for its key; unlisted and withdrawn packs have none", async () => {
    const url = new URL(tag(await page("/divisions/ann/live"), "og:image")!);
    const r = await file(url.pathname + url.search);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("immutable");
    const png = new Uint8Array(await r.arrayBuffer());
    const v = new DataView(png.buffer, png.byteOffset);
    expect([v.getUint32(16), v.getUint32(20)]).toEqual([1200, 630]);
    for (const s of ["quiet", "gone", "none"]) expect((await file(`/og/divisions/ann/${s}.png`)).status).toBe(404);
  });

  test("sitemap lists /divisions and listed packs only", async () => {
    expect(await (await file("/sitemap/pages.xml")).text()).toContain(`<loc>${ORIGIN}/divisions</loc>`);
    expect(await (await file("/sitemap.xml")).text()).toContain(`${ORIGIN}/sitemap/divisions.xml`);
    const x = await (await file("/sitemap/divisions.xml")).text();
    expect(x).toContain(`<loc>${ORIGIN}/divisions/ann/live</loc>`);
    expect(x).not.toContain("quiet");
    expect(x).not.toContain("gone");
  });
});
