/** Renders the per-page `<head>` block (title, description, robots, canonical, Open Graph, Twitter, JSON-LD, icons) and puts it into the web shell. */
/** Share image size every platform handles (1.91:1). */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

export interface Site { name: string; origin: string }

/** What one page says about itself; `seo.pages.ts` builds it from the path. */
export interface PageMeta {
  /** Full document title (already "Page · Site"). */
  title: string;
  description: string;
  /** Canonical path with its query ("/market?category=docs"); absent on noindex pages. */
  path?: string;
  noindex?: boolean;
  /** noindex pages that still pass links on (search results). */
  follow?: boolean;
  /** Link preview; absent = no Open Graph / Twitter tags (private or missing pages show a bare link). */
  share?: { image: string; alt: string };
  jsonLd?: object[];
  /** Fallback HTML for `#root` (see seo.body.ts); crawlers that skip JS read it. */
  body?: string;
  /** Set for pages that do not exist: the shell is still served so the SPA shows its own not-found page. */
  status?: 404;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** HTML-escapes text for element content and attribute values. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]!);

const meta = (attr: "name" | "property", key: string, value: string): string => `<meta ${attr}="${key}" content="${esc(value)}">`;
/** JSON for a `<script>`: "<" escaped so a bot name cannot close the tag. */
const json = (o: object): string => JSON.stringify(o).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, " ");

/** Static head items every page has: theme colour, icons, manifest. Paths are served by seo.static.ts. */
const STATIC_HEAD = [
  '<meta name="theme-color" content="#fcfcfc" media="(prefers-color-scheme: light)">',
  '<meta name="theme-color" content="#0b1220" media="(prefers-color-scheme: dark)">',
  '<link rel="icon" href="/favicon.ico" sizes="48x48">',
  '<link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any">',
  '<link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32">',
  '<link rel="icon" href="/favicon-16x16.png" type="image/png" sizes="16x16">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">',
  '<link rel="manifest" href="/site.webmanifest">',
];

export function renderHead(m: PageMeta, site: Site): string {
  const url = (p: string) => `${site.origin}${p}`;
  const robots = m.noindex ? `noindex,${m.follow ? "follow" : "nofollow"}` : "index,follow,max-image-preview:large";
  const out = [`<title>${esc(m.title)}</title>`, meta("name", "description", m.description), meta("name", "robots", robots)];
  if (m.path && !m.noindex) out.push(`<link rel="canonical" href="${esc(url(m.path))}">`);
  if (m.share) {
    const image = url(m.share.image);
    out.push(
      meta("property", "og:type", "website"), meta("property", "og:site_name", site.name), meta("property", "og:title", m.title),
      meta("property", "og:description", m.description), meta("property", "og:image", image), meta("property", "og:image:type", "image/png"),
      meta("property", "og:image:width", String(OG_WIDTH)), meta("property", "og:image:height", String(OG_HEIGHT)), meta("property", "og:image:alt", m.share.alt),
      meta("name", "twitter:card", "summary_large_image"), meta("name", "twitter:title", m.title), meta("name", "twitter:description", m.description),
      meta("name", "twitter:image", image), meta("name", "twitter:image:alt", m.share.alt),
    );
    if (m.path) out.push(meta("property", "og:url", url(m.path)));
  }
  out.push(...STATIC_HEAD);
  for (const o of m.jsonLd ?? []) out.push(`<script type="application/ld+json">${json(o)}</script>`);
  return out.join("\n    ");
}

/** The shell's `<title>` stands in for the whole block; a shell without one gets the block before `</head>`. */
/** Fills the shell's empty root element; a shell without one is returned as is. */
export function injectBody(shell: string, body: string): string {
  return shell.replace(/<div id=("?)root\1>\s*<\/div>/i, (m) => m.replace(/>\s*<\/div>$/, () => `>${body}</div>`));
}

export function injectHead(shell: string, block: string): string {
  const withTitle = shell.replace(/<title>[^<]*<\/title>/i, () => block);
  return withTitle !== shell ? withTitle : shell.replace(/<\/head>/i, () => `${block}\n  </head>`);
}
