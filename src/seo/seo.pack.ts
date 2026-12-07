/** Division pages: head meta, JSON-LD and share card of one pack. Unlisted, removed, withdrawn or unknown packs are noindex with no preview. */
import type { Database } from "bun:sqlite";
import { getPack, type PackRow } from "../db/index.ts";
import { isHandle, isSlug } from "../api/api.params.ts";
import { clip, pageTitle } from "./seo.title.ts";
import { notFoundBody, packBody } from "./seo.body.ts";
import type { PageMeta, Site } from "./seo.html.ts";
import type { OgCard } from "./seo.og.card.ts";

const DESCRIPTION_MAX = 160;

/** Only a listed pack with a version and every member still available gets indexed and previewed. */
export const isPublicPack = (p: PackRow | null): p is PackRow => !!p && p.status === "listed" && !!p.latestVersion && !p.withdrawn;

/** The pack for `/divisions/{author}/{slug}` if it is public, else null. */
export const findPublicPack = (db: Database, author: string, slug: string): PackRow | null => {
  const p = isHandle(author) && isSlug(slug) ? getPack(db, author, slug) : null;
  return isPublicPack(p) ? p : null;
};

const membersLabel = (n: number): string => `${n} ${n === 1 ? "bot" : "bots"}`;

/** Short hash of what the share card shows; it is the `v` of the image URL. */
export const packKey = (p: PackRow, site: string): string =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify([site, p.name, p.purpose, p.authorHandle, p.members])).digest("hex").slice(0, 12);

export const packImagePath = (p: PackRow, site: string): string => `/og/divisions/${p.authorHandle}/${p.slug}.png?v=${packKey(p, site)}`;

/** The card data for a pack: the manager face, name, purpose, member count and author. */
export const packCard = (p: PackRow, siteName: string): OgCard => ({
  siteName, title: p.name, summary: p.purpose, author: p.authorHandle, note: `${membersLabel(p.members)} · division`, icon: { kind: "bot", id: "manager", color: "teal" },
});

/** Meta for `/divisions/{author}/{slug}`. */
export function packMeta(db: Database, site: Site, author: string, slug: string): PageMeta {
  const p = findPublicPack(db, author, slug);
  if (!p) return { title: pageTitle("Division not found", site.name), description: `This division is not available on ${site.name}.`, noindex: true, status: 404, body: notFoundBody() };
  const path = `/divisions/${p.authorHandle}/${p.slug}`;
  const description = clip(p.purpose, DESCRIPTION_MAX);
  const ld = {
    "@context": "https://schema.org", "@type": "CreativeWork", name: p.name, description, url: `${site.origin}${path}`, image: `${site.origin}${packImagePath(p, site.name)}`,
    author: { "@type": "Person", name: p.authorHandle }, datePublished: p.createdAt, dateModified: p.updatedAt, version: p.latestVersion,
    keywords: p.tags.join(", "), numberOfItems: p.members,
  };
  return {
    title: pageTitle(`${p.name} by @${p.authorHandle}`, site.name), description, path,
    share: { image: packImagePath(p, site.name), alt: `${p.name}: ${clip(p.purpose, 80)}` }, jsonLd: [ld], body: packBody(p),
  };
}
