/** SEO surface of the server: page HTML with per-route meta, share images, sitemap, robots, icons and manifest. */
import type { Database } from "bun:sqlite";
import type { RateLimiter } from "../auth/rate.limit.ts";
import { handleOg } from "./seo.og.ts";
import { injectBody, injectHead, renderHead, type Site } from "./seo.html.ts";
import { resolveMeta } from "./seo.pages.ts";
import { handleSitemap } from "./seo.sitemap.ts";
import { handleStatic } from "./seo.static.ts";
import { getSetting } from "../settings/settings.store.ts";

export interface SeoDeps {
  db: Database;
  env: Record<string, string | undefined>;
  iconsDir: string;
  /** Render budget per client for share images (cache misses only). */
  ogLimiter: RateLimiter;
  ipSalt: () => string;
  /** The web shell's HTML (the HTML import served at its own path). */
  /** A failed shell build may come back as the bundler's own response (dev error page), passed through as is. */
  shell: (req: Request) => Promise<string | Response>;
}

/** A last path segment with an extension: a file request, never a page of the web UI. */
const FILE_LIKE = /\/[^/]*\.[A-Za-z0-9]{1,8}$/;
const DEFAULT_NAME = "Agent Market";
/** Paths answered by `handleSeoFile` (the server routes exactly these). */
export const SEO_FILE_ROUTES = ["/robots.txt", "/sitemap.xml", "/sitemap/*", "/site.webmanifest", "/favicon.ico", "/favicon.svg", "/favicon-16x16.png", "/favicon-32x32.png",
  "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/og/*"] as const;

/** Name and public origin from the settings (env wins, as everywhere); without a public URL the request's own origin stands in. */
function siteOf(d: SeoDeps, req: Request): Site & { fixed: boolean } {
  const pick = (k: string) => d.env[k] || getSetting(d.db, k) || "";
  const fixed = !!pick("PUBLIC_ORIGIN");
  return { name: pick("MARKET_NAME") || DEFAULT_NAME, origin: (pick("PUBLIC_ORIGIN") || new URL(req.url).origin).replace(/\/+$/, ""), fixed };
}

/** robots.txt, sitemaps, icons, manifest and share images. */
export async function handleSeoFile(req: Request, d: SeoDeps, ip = "unknown"): Promise<Response> {
  const path = new URL(req.url).pathname;
  const site = siteOf(d, req);
  const res = handleStatic(path, site) ?? handleSitemap(path, d.db, site) ?? (await handleOg(req, { db: d.db, site, iconsDir: d.iconsDir, limiter: d.ogLimiter, ip, ipSalt: d.ipSalt }));
  if (!res) return new Response("Not found", { status: 404 });
  // Without a configured public URL the links in these files come from the Host header: a shared cache must not keep them.
  if (!site.fixed && /^\/(robots\.txt|sitemap)/.test(path)) res.headers.set("cache-control", "no-store");
  return res;
}

/** The web shell with this page's meta in its head. Crawlers do not run JS, so what they read has to be here. */
export async function handlePage(req: Request, d: SeoDeps): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(req.url);
  const site = siteOf(d, req);
  // A missing file (`/llms.txt`, `/sw.js`) must not come back as the app shell with a 200.
  if (FILE_LIKE.test(url.pathname)) return new Response("Not found", { status: 404 });
  const meta = resolveMeta(url.pathname, { db: d.db, site, query: url.searchParams });
  const shell = await d.shell(req);
  if (shell instanceof Response) return shell;
  const html = injectBody(injectHead(shell, renderHead(meta, site)), meta.body ?? "");
  const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" };
  if (meta.noindex) headers["x-robots-tag"] = `noindex, ${meta.follow ? "follow" : "nofollow"}`;
  return new Response(req.method === "HEAD" ? null : html, { status: meta.status ?? 200, headers });
}
