import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listedAgent, startMarket, type Market } from "./api.fixture.ts";
import { setAgentStatus } from "../src/db/index.ts";
import { handlePage, handleSeoFile, type SeoDeps } from "../src/seo/seo.handler.ts";
import { esc, injectHead } from "../src/seo/seo.html.ts";
import { wrapText } from "../src/seo/seo.og.card.ts";
import { clip } from "../src/seo/seo.title.ts";

const ORIGIN = "https://market.test"; // test-only
const SHELL = "<!doctype html><html><head><title>agent-market</title></head><body><div id=root></div></body></html>";
const EVIL = '"><script>alert(1)</script> & <b>';

let m: Market;
let d: SeoDeps;
const page = async (path: string) => { const r = await handlePage(new Request(`${ORIGIN}${path}`), d); return { r, html: await r.text() }; };
const file = (path: string, init?: RequestInit) => handleSeoFile(new Request(`${ORIGIN}${path}`, init), d);
const tag = (html: string, attr: string) => new RegExp(`<meta (?:property|name)="${attr}" content="([^"]*)"`).exec(html)?.[1];

beforeAll(async () => {
  m = await startMarket();
  d = { db: m.db, env: { PUBLIC_ORIGIN: ORIGIN, MARKET_NAME: "Test Market" }, iconsDir: join(mkdtempSync(join(tmpdir(), "seo-icons-")), "icons"), shell: async () => SHELL };
  await listedAgent(m.db, m.signer, "dana", "reviewer", "body", "1.0.0", { title: "PR Reviewer", summary: "Reviews pull requests for tests and security." });
  await listedAgent(m.db, m.signer, "dana", "evil", "body", "1.0.0", { title: EVIL, summary: EVIL });
  const hidden = await listedAgent(m.db, m.signer, "eve", "hidden", "body");
  setAgentStatus(m.db, hidden.agent.id, "unlisted");
});
afterAll(() => m.stop());

describe("page meta", () => {
  test("home: canonical, Open Graph, Twitter card, WebSite + SearchAction", async () => {
    const { r, html } = await page("/");
    expect(r.headers.get("x-robots-tag")).toBeNull();
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/">`);
    expect(tag(html, "og:site_name")).toBe("Test Market");
    expect(tag(html, "og:image")).toMatch(new RegExp(`^${ORIGIN}/og/default\\.png\\?v=`));
    expect(tag(html, "twitter:card")).toBe("summary_large_image");
    expect(html).toContain('"@type":"SearchAction"');
    expect(html).not.toContain("<title>agent-market</title>");
  });

  test("bot page: name, summary, author, per-bot image and SoftwareApplication", async () => {
    const { html } = await page("/market/dana/reviewer");
    expect(html).toContain("<title>PR Reviewer by @dana · Test Market</title>");
    expect(tag(html, "description")).toBe("Reviews pull requests for tests and security.");
    expect(tag(html, "og:url")).toBe(`${ORIGIN}/market/dana/reviewer`);
    expect(tag(html, "og:image")).toMatch(new RegExp(`^${ORIGIN}/og/bots/dana/reviewer\\.png\\?v=[0-9a-f]{12}$`));
    expect(tag(html, "og:image:width")).toBe("1200");
    expect(html).toContain('"@type":"SoftwareApplication"');
    expect(html).toContain('"name":"dana"');
  });

  test("names and summaries are escaped in tags and cannot close the JSON-LD script", async () => {
    const { html } = await page("/market/dana/evil");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<b>");
    expect(tag(html, "og:title")).toContain("&quot;&gt;&lt;script&gt;");
    const ld = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]!;
    expect(JSON.parse(ld).name).toBe(EVIL);
  });

  test("private areas, auth pages and unknown paths are noindex with no canonical", async () => {
    for (const p of ["/build", "/build/dana/reviewer", "/profile/bots", "/admin", "/dev/logs", "/setup", "/login", "/nope"]) {
      const { r, html } = await page(p);
      expect(tag(html, "robots")).toBe("noindex,nofollow");
      expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain("og:image");
    }
  });

  test("market: category is indexable with its own canonical, search is noindex,follow", async () => {
    const cat = await page("/market?category=docs&sort=rating");
    expect(cat.html).toContain(`<link rel="canonical" href="${ORIGIN}/market?category=docs">`);
    expect(cat.html).toContain("Docs bots");
    const q = await page(`/market?q=${encodeURIComponent(EVIL)}`);
    expect(tag(q.html, "robots")).toBe("noindex,follow");
    expect(q.html).not.toContain("<script>alert(1)");
  });

  test("unlisted, removed and unknown bots get no preview and noindex", async () => {
    for (const p of ["/market/eve/hidden", "/market/nobody/none", "/market/%E0%A4%A/%E0"]) {
      const { html } = await page(p);
      expect(tag(html, "robots")).toBe("noindex,nofollow");
      expect(html).not.toContain("og:title");
      expect(html).not.toContain("hidden");
    }
  });

  test("injectHead replaces the title, or falls back to before </head>; esc covers quotes", () => {
    expect(injectHead(SHELL, "<title>X</title><meta a>")).toContain("<head><title>X</title><meta a></head>");
    expect(injectHead("<head></head>", "<b>")).toBe("<head><b>\n  </head>");
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(clip(`${"word ".repeat(60)}`, 160).length).toBeLessThanOrEqual(160);
    expect(wrapText("a ".repeat(400), 29, false, 660, 3)).toHaveLength(3);
  });
});

describe("share image", () => {
  const dims = (png: Uint8Array) => { const v = new DataView(png.buffer, png.byteOffset); return [v.getUint32(16), v.getUint32(20)]; };

  test("bot image is a 1200x630 PNG under 300 KB, immutable for its own key, with ETag and 304", async () => {
    const html = (await page("/market/dana/reviewer")).html;
    const url = new URL(tag(html, "og:image")!);
    const r = await file(url.pathname + url.search);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const png = new Uint8Array(await r.arrayBuffer());
    expect(Array.from(png.subarray(1, 4))).toEqual([0x50, 0x4e, 0x47]);
    expect(dims(png)).toEqual([1200, 630]);
    expect(png.length).toBeLessThan(300_000);
    const again = await file(url.pathname + url.search, { headers: { "if-none-match": r.headers.get("etag")! } });
    expect(again.status).toBe(304);
    expect((await file(`${url.pathname}?v=stale`)).headers.get("cache-control")).not.toContain("immutable");
  });

  test("the key changes with the bot, so a rating or title change gets a new URL", async () => {
    const before = tag((await page("/market/dana/reviewer")).html, "og:image");
    m.db.query("UPDATE agents SET rating_avg = 4.5, rating_count = 3 WHERE slug = 'reviewer'").run();
    expect(tag((await page("/market/dana/reviewer")).html, "og:image")).not.toBe(before);
  });

  test("site image works and unlisted or unknown bots have none", async () => {
    const r = await file("/og/default.png");
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(dims(new Uint8Array(await r.arrayBuffer()))).toEqual([1200, 630]);
    expect((await file("/og/bots/eve/hidden.png")).status).toBe(404);
    expect((await file("/og/bots/dana/evil.png")).status).toBe(200); // hostile text still renders (escaped in the SVG)
  });
});

describe("robots, sitemap, manifest, icons", () => {
  test("robots.txt hides app areas and points at the sitemap", async () => {
    const t = await (await file("/robots.txt")).text();
    for (const p of ["/admin", "/build", "/profile", "/dev", "/v1/"]) expect(t).toContain(`Disallow: ${p}`);
    expect(t).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  test("sitemap index lists the pages file and one bots page; listed bots only", async () => {
    const idx = await (await file("/sitemap.xml")).text();
    expect(idx).toContain(`${ORIGIN}/sitemap/pages.xml`);
    expect(idx).toContain(`${ORIGIN}/sitemap/bots-0.xml`);
    expect(idx).not.toContain("bots-1.xml");
    const bots = await (await file("/sitemap/bots-0.xml")).text();
    expect(bots).toContain(`${ORIGIN}/market/dana/reviewer`);
    expect(bots).not.toContain("eve/hidden");
    expect(bots).not.toContain("<script>");
    expect(await (await file("/sitemap/pages.xml")).text()).toContain(`<loc>${ORIGIN}/market</loc>`);
    expect(await (await file("/sitemap/bots-9.xml")).text()).not.toContain("<loc>");
  });

  test("manifest carries the site name and 192/512 icons; icons are served with their types", async () => {
    const man = await (await file("/site.webmanifest")).json();
    expect(man.name).toBe("Test Market");
    expect(man.icons.map((i: { sizes: string }) => i.sizes)).toEqual(["192x192", "512x512", "512x512"]);
    for (const [p, type] of [["/favicon.ico", "image/x-icon"], ["/favicon.svg", "image/svg+xml"], ["/apple-touch-icon.png", "image/png"], ["/icon-192.png", "image/png"], ["/icon-512.png", "image/png"]] as const) {
      const r = await file(p);
      expect(r.headers.get("content-type")).toBe(type);
      expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(100);
    }
    const apple = new Uint8Array(await (await file("/apple-touch-icon.png")).arrayBuffer());
    expect(new DataView(apple.buffer).getUint32(16)).toBe(180);
  });
});
