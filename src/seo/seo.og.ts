/** GET /og/default.png and /og/bots/{author}/{slug}.png: the 1200x630 share images, rendered on demand and cached by content key. */
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { ipKey, type RateLimiter } from "../auth/rate.limit.ts";
import { findAgent } from "../api/agents.api.ts";
import { withEtag } from "../api/api.errors.ts";
import { botCard, cardKey } from "./seo.bot.ts";
import { findPublicPack, packCard, packKey } from "./seo.pack.ts";
import { cardSvg, type OgCard } from "./seo.og.card.ts";
import type { Site } from "./seo.html.ts";
import { svgToPng } from "./seo.png.ts";
import { OG_WIDTH } from "./seo.html.ts";

export interface OgDeps {
  db: Database; site: Site; iconsDir: string;
  /** Caps renders (cache misses) per client; cached images are never limited. */
  limiter: RateLimiter;
  ip: string;
  ipSalt: () => string;
}

/** Bump when the card design changes so cached images and ETags renew. */
const DESIGN = "1";
/** Memory bound of the render cache (a card is 40-80 KB). */
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, max-age=300";
const TOO_MANY = new Response("Too many image renders; retry shortly", { status: 429, headers: { "retry-after": "30" } });
const FILE = /^\/og\/(bots|divisions)\/([^/]+)\/([^/]+)\.png$/;

// Map order is recency: a hit moves the entry to the end, eviction takes from the front until the byte bound holds.
const cache = new Map<string, Uint8Array<ArrayBuffer>>();
let cachedBytes = 0;
/** One render per key at a time: concurrent requests for the same card share the promise. */
const inflight = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

function remember(key: string, png: Uint8Array<ArrayBuffer>): void {
  cache.set(key, png);
  cachedBytes += png.length;
  for (const [k, v] of cache) {
    if (cachedBytes <= MAX_CACHE_BYTES || cache.size === 1) break;
    cache.delete(k);
    cachedBytes -= v.length;
  }
}

/** The cached card, or a render (shared between callers); null when this client is over its render budget. */
async function render(key: string, d: OgDeps, card: () => Promise<OgCard> | OgCard): Promise<Uint8Array<ArrayBuffer> | null> {
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const pending = inflight.get(key);
  if (pending) return pending;
  if (!d.limiter.take(ipKey(d.ip, d.ipSalt()), Date.now())) return null;
  const job = (async () => {
    const png = new Uint8Array(await svgToPng(cardSvg(await card()), OG_WIDTH));
    remember(key, png);
    return png;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** PNG icon as a data URI, for the card; null when the file is missing. */
const readIcon = (dir: string) => async (sha: string): Promise<string | null> => {
  const f = Bun.file(join(dir, `${sha}.png`));
  return (await f.exists()) ? `data:image/png;base64,${Buffer.from(await f.arrayBuffer()).toString("base64")}` : null;
};

/** Immutable cache only when the URL's `v` is the current content key; a stale `v` is served but revalidated soon. */
const respond = (req: Request, png: Uint8Array<ArrayBuffer>, key: string): Response =>
  withEtag(req, png, "image/png", new URL(req.url).searchParams.get("v") === key ? IMMUTABLE : REVALIDATE, { "x-content-type-options": "nosniff" });

/** The image for the request path, or null when it is not an og path. */
export async function handleOg(req: Request, d: OgDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (path === "/og/default.png") {
    const key = new Bun.CryptoHasher("sha256").update(d.site.name).digest("hex").slice(0, 8);
    const png = await render(`d:${DESIGN}:${key}`, d, () => ({ siteName: d.site.name, title: d.site.name, summary: "Hire ready-made Claude Code agents. Every version is signed and scanned.", icon: { kind: "bot", id: "manager", color: "violet" } }));
    return png ? respond(req, png, key) : TOO_MANY;
  }
  const m = FILE.exec(path);
  if (!m) return null;
  let author: string, slug: string;
  try { [author, slug] = [decodeURIComponent(m[2]!), decodeURIComponent(m[3]!)]; } catch { return new Response("Not found", { status: 404 }); }
  if (m[1] === "divisions") {
    const p = findPublicPack(d.db, author, slug);
    if (!p) return new Response("Not found", { status: 404 });
    const pk = packKey(p, d.site.name);
    const png = await render(`p:${DESIGN}:${p.id}:${pk}`, d, () => packCard(p, d.site.name));
    return png ? respond(req, png, pk) : TOO_MANY;
  }
  const a = findAgent(d.db, author, slug);
  if (!a) return new Response("Not found", { status: 404 });
  const key = cardKey(a, d.site.name);
  const png = await render(`b:${DESIGN}:${a.id}:${key}`, d, () => botCard(a, d.site.name, readIcon(d.iconsDir)));
  return png ? respond(req, png, key) : TOO_MANY;
}
