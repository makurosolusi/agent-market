/** SEO surface of the server: page HTML with per-route meta, share images, sitemap, robots, icons and manifest. */
import type { Database } from "bun:sqlite";
import { handleOg } from "./seo.og.ts";
import { injectHead, renderHead, type Site } from "./seo.html.ts";
import { resolveMeta } from "./seo.pages.ts";
import { handleSitemap } from "./seo.sitemap.ts";
import { handleStatic } from "./seo.static.ts";
import { getSetting } from "../settings/settings.store.ts";

export interface SeoDeps {
  db: Database;
  env: Record<string, string | undefined>;
  iconsDir: string;
  /** The web shell's HTML (the HTML import served at its own path). */
  shell: (req: Request) => Promise<string>;
}

const DEFAULT_NAME = "Agent Market";
/** Paths answered by `handleSeoFile` (the server routes exactly these). */
export const SEO_FILE_ROUTES = ["/robots.txt", "/sitemap.xml", "/sitemap/*", "/site.webmanifest", "/favicon.ico", "/favicon.svg", "/favicon-16x16.png", "/favicon-32x32.png",
  "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/og/*"] as const;

/** Name and public origin from the settings (env wins, as everywhere); without a public URL the request's own origin stands in. */
function siteOf(d: SeoDeps, req: Request): Site {
  const pick = (k: string) => d.env[k] || getSetting(d.db, k) || "";
  return { name: pick("MARKET_NAME") || DEFAULT_NAME, origin: (pick("PUBLIC_ORIGIN") || new URL(req.url).origin).replace(/\/+$/, "") };
}

/** robots.txt, sitemaps, icons, manifest and share images. */
export async function handleSeoFile(req: Request, d: SeoDeps): Promise<Response> {
  const path = new URL(req.url).pathname;
  const site = siteOf(d, req);
  const res = handleStatic(path, site) ?? handleSitemap(path, d.db, site) ?? (await handleOg(req, { db: d.db, site, iconsDir: d.iconsDir }));
  return res ?? new Response("Not found", { status: 404 });
}

/** The web shell with this page's meta in its head. Crawlers do not run JS, so what they read has to be here. */
export async function handlePage(req: Request, d: SeoDeps): Promise<Response> {
  const url = new URL(req.url);
  const site = siteOf(d, req);
  const meta = resolveMeta(url.pathname, { db: d.db, site, query: url.searchParams });
  const html = injectHead(await d.shell(req), renderHead(meta, site));
  const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" };
  if (meta.noindex) headers["x-robots-tag"] = `noindex, ${meta.follow ? "follow" : "nofollow"}`;
  return new Response(req.method === "HEAD" ? null : html, { headers });
}
