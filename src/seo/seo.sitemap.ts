/** robots.txt, the sitemap index and its pages. Bots are read in id-ordered pages, so no response holds the whole catalogue. */
import type { Database } from "bun:sqlite";
import { listPacks } from "../db/index.ts";
import { esc, type Site } from "./seo.html.ts";

/** Well under the protocol's 50,000 URLs per file. */
export const SITEMAP_PAGE_SIZE = 5000;
const XML = "application/xml; charset=utf-8";
const CACHE = "public, max-age=3600";
const BOTS_FILE = /^\/sitemap\/bots-(\d{1,6})\.xml$/;

/** Paths that never belong in a crawl: the app areas behind sign-in, the API and the internal shell. */
const DISALLOW = ["/build", "/profile", "/admin", "/dev", "/setup", "/login", "/auth/", "/api/", "/v1/", "/_shell"];

export const robotsTxt = (site: Site): string =>
  `User-agent: *\n${DISALLOW.map((p) => `Disallow: ${p}`).join("\n")}\nAllow: /og/\nAllow: /assets/icons/\n\nSitemap: ${site.origin}/sitemap.xml\n`;

const urlset = (rows: { loc: string; lastmod?: string }[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows
    .map((r) => `<url><loc>${esc(r.loc)}</loc>${r.lastmod ? `<lastmod>${esc(r.lastmod)}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`;

const LISTED = "a.status = 'listed' AND a.latest_version IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = a.id AND (l.archived_at IS NOT NULL OR l.deleted_at IS NOT NULL))";

/** Pages that hold fixed (non-bot) URLs. A pack or division source adds one `{ loc }` list here. */
const staticUrls = (site: Site) => ["/", "/market", "/divisions", "/about", "/faces"].map((p) => ({ loc: `${site.origin}${p}` }));

function botRows(db: Database, site: Site, page: number) {
  const rows = db.query(`SELECT u.handle AS handle, a.slug AS slug, a.updated_at AS updated FROM agents a JOIN users u ON u.id = a.author_id WHERE ${LISTED} ORDER BY a.id LIMIT ? OFFSET ?`)
    .all(SITEMAP_PAGE_SIZE, page * SITEMAP_PAGE_SIZE) as { handle: string; slug: string; updated: string }[];
  return rows.map((r) => ({ loc: `${site.origin}/market/${r.handle.toLowerCase()}/${r.slug}`, lastmod: r.updated }));
}

/** Listed divisions (listPacks hides unlisted, removed and withdrawn ones). ponytail: one file capped at SITEMAP_PAGE_SIZE; page it like bots when divisions near that. */
function packRows(db: Database, site: Site) {
  const rows: { loc: string; lastmod: string }[] = [];
  for (let cursor: string | null | undefined; rows.length < SITEMAP_PAGE_SIZE; ) {
    const page = listPacks(db, { cursor, limit: 100 });
    rows.push(...page.items.map((p) => ({ loc: `${site.origin}/divisions/${p.authorHandle}/${p.slug}`, lastmod: p.updatedAt })));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return rows.slice(0, SITEMAP_PAGE_SIZE);
}

function sitemapIndex(db: Database, site: Site): string {
  const n = (db.query(`SELECT COUNT(*) AS n FROM agents a WHERE ${LISTED}`).get() as { n: number }).n;
  const files = ["/sitemap/pages.xml", "/sitemap/divisions.xml", ...Array.from({ length: Math.ceil(n / SITEMAP_PAGE_SIZE) }, (_, i) => `/sitemap/bots-${i}.xml`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((f) => `<sitemap><loc>${esc(site.origin + f)}</loc></sitemap>`).join("\n")}\n</sitemapindex>\n`;
}

/** The response for /robots.txt, /sitemap.xml, /sitemap/pages.xml or /sitemap/bots-N.xml; null for other paths. */
export function handleSitemap(path: string, db: Database, site: Site): Response | null {
  const headers = { "content-type": XML, "cache-control": CACHE };
  if (path === "/robots.txt") return new Response(robotsTxt(site), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": CACHE } });
  if (path === "/sitemap.xml") return new Response(sitemapIndex(db, site), { headers });
  if (path === "/sitemap/pages.xml") return new Response(urlset(staticUrls(site)), { headers });
  if (path === "/sitemap/divisions.xml") return new Response(urlset(packRows(db, site)), { headers });
  const m = BOTS_FILE.exec(path);
  return m ? new Response(urlset(botRows(db, site, Number(m[1]))), { headers }) : null;
}
