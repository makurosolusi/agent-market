/** GET /og/default.png and /og/bots/{author}/{slug}.png: the 1200x630 share images, rendered on demand and cached by content key. */
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { findAgent } from "../api/agents.api.ts";
import { withEtag } from "../api/api.errors.ts";
import { botCard, cardKey } from "./seo.bot.ts";
import { cardSvg, type OgCard } from "./seo.og.card.ts";
import type { Site } from "./seo.html.ts";
import { svgToPng } from "./seo.png.ts";
import { OG_WIDTH } from "./seo.html.ts";

export interface OgDeps { db: Database; site: Site; iconsDir: string }

/** Bump when the card design changes so cached images and ETags renew. */
const DESIGN = "1";
const MAX_CACHED = 300;
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, max-age=300";
const FILE = /^\/og\/bots\/([^/]+)\/([^/]+)\.png$/;

const cache = new Map<string, Uint8Array<ArrayBuffer>>();

async function render(key: string, card: () => Promise<OgCard> | OgCard): Promise<Uint8Array<ArrayBuffer>> {
  const hit = cache.get(key);
  if (hit) return hit;
  const png = new Uint8Array(await svgToPng(cardSvg(await card()), OG_WIDTH));
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, png);
  return png;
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
    const png = await render(`d:${DESIGN}:${key}`, () => ({ siteName: d.site.name, title: d.site.name, summary: "Hire ready-made Claude Code agents. Every version is signed and scanned.", icon: { kind: "bot", id: "manager", color: "violet" } }));
    return respond(req, png, key);
  }
  const m = FILE.exec(path);
  if (!m) return null;
  let author: string, slug: string;
  try { [author, slug] = [decodeURIComponent(m[1]!), decodeURIComponent(m[2]!)]; } catch { return new Response("Not found", { status: 404 }); }
  const a = findAgent(d.db, author, slug);
  if (!a) return new Response("Not found", { status: 404 });
  const key = cardKey(a, d.site.name);
  const png = await render(`b:${DESIGN}:${a.id}:${key}`, () => botCard(a, d.site.name, readIcon(d.iconsDir)));
  return respond(req, png, key);
}
