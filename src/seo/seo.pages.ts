/** Which meta each web route gets. Adding a page kind (a pack, a division) is one entry in PAGES. */
import type { Database } from "bun:sqlite";
import { homeBody, notFoundBody, textBody } from "./seo.body.ts";
import { botMeta } from "./seo.bot.ts";
import { packMeta } from "./seo.pack.ts";
import { clip, pageTitle } from "./seo.title.ts";
import type { PageMeta, Site } from "./seo.html.ts";

export interface PageCtx { db: Database; site: Site; query: URLSearchParams }
type Resolver = (m: RegExpExecArray, c: PageCtx) => PageMeta;

/** Image every non-bot page shares; the `v` follows the site name so a rename refreshes it. */
export const defaultImagePath = (siteName: string): string => `/og/default.png?v=${new Bun.CryptoHasher("sha256").update(siteName).digest("hex").slice(0, 8)}`;

const TAGLINE = "Hire ready-made Claude Code agents";
const ABOUT = "The catalogue of Claude Code subagents that claude-manager hires from. Every version is signed, scanned and installs with one command.";
const CATEGORY = /^[a-z0-9-]{1,40}$/;
const SEARCH_MAX = 60;

const CAT_ABOUT = (category: string): string => `${label(category)} subagents for Claude Code: signed, scanned and ready to hire with one command.`;
const share = (c: PageCtx, alt: string) => ({ image: defaultImagePath(c.site.name), alt });
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const home: Resolver = (_m, c) => ({
  title: `${c.site.name}: ${TAGLINE}`, description: ABOUT, path: "/", share: share(c, `${c.site.name}: ${TAGLINE}`), body: homeBody(c.db, c.site, ABOUT),
  jsonLd: [
    { "@context": "https://schema.org", "@type": "WebSite", name: c.site.name, url: c.site.origin,
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${c.site.origin}/market?q={search_term_string}` }, "query-input": "required name=search_term_string" } },
    { "@context": "https://schema.org", "@type": "Organization", name: c.site.name, url: c.site.origin, logo: `${c.site.origin}/icon-512.png` },
  ],
});

/** Browse: the plain list and category pages are indexable; free-text search results are not (endless near-duplicates), but links on them are followed. */
const market: Resolver = (_m, c) => {
  const q = clip(c.query.get("q") ?? "", SEARCH_MAX);
  const cat = c.query.get("category") ?? "";
  const category = CATEGORY.test(cat) ? cat : "";
  if (q) return { title: pageTitle(`Search: ${q}`, c.site.name), description: `Bots matching "${q}" on ${c.site.name}.`, noindex: true, follow: true, share: share(c, `${c.site.name}: search`), body: textBody(`Search: ${q}`, `Bots matching "${q}".`) };
  const name = category ? `${label(category)} bots` : "Browse bots";
  return {
    title: pageTitle(name, c.site.name), path: category ? `/market?category=${category}` : "/market", share: share(c, name), body: textBody(name, category ? CAT_ABOUT(category) : ABOUT),
    description: category ? CAT_ABOUT(category) : ABOUT,
  };
};

const PAGES: [RegExp, Resolver][] = [
  [/^\/$/, home],
  [/^\/market$/, market],
  [/^\/market\/([^/]+)\/([^/]+)$/, (m, c) => botMeta(c.db, c.site, decodeURIComponent(m[1]!), decodeURIComponent(m[2]!))],
  [/^\/divisions$/, (_m, c) => {
    const description = `Divisions: ready-made teams of Claude Code agents on ${c.site.name}, hired together with one command.`;
    return { title: pageTitle("Divisions", c.site.name), description, path: "/divisions", share: share(c, "Divisions"), body: textBody("Divisions", description) };
  }],
  [/^\/divisions\/([^/]+)\/([^/]+)$/, (m, c) => packMeta(c.db, c.site, decodeURIComponent(m[1]!), decodeURIComponent(m[2]!))],
  [/^\/about$/, (_m, c) => ({ title: pageTitle("About", c.site.name), description: ABOUT, path: "/about", share: share(c, c.site.name), body: textBody("About", ABOUT) })],
  [/^\/faces$/, (_m, c) => {
    const description = `The ${c.site.name} bot faces: pick one as the icon of your agent.`;
    return { title: pageTitle("Bot faces", c.site.name), description, path: "/faces", share: share(c, "Bot faces"), body: textBody("Bot faces", description) };
  }],
];

/** Real app routes of the web UI (behind sign-in, or moved): served as 200 but kept out of search and previews. */
const APP_AREA = /^\/(build|login|profile|admin|setup|dev|bots)(\/|$)/;

/** App areas stay out of search and previews; every other unknown path is a 404 with the same shell (the SPA draws its not-found page). */
const hidden = (c: PageCtx, path: string): PageMeta =>
  APP_AREA.test(path) ? { title: c.site.name, description: ABOUT, noindex: true, body: textBody(c.site.name, ABOUT) }
    : { title: pageTitle("Page not found", c.site.name), description: ABOUT, noindex: true, status: 404, body: notFoundBody() };

export function resolveMeta(path: string, c: PageCtx): PageMeta {
  for (const [re, fn] of PAGES) {
    const m = re.exec(path);
    if (!m) continue;
    try {
      return fn(m, c);
    } catch (e) {
      if (!(e instanceof URIError)) throw new Error(`seo: meta for ${path} failed: ${(e as Error).message}`, { cause: e });
      break; // malformed percent-encoding: treat as an unknown page
    }
  }
  return hidden(c, path);
}
