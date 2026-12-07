/** Bot pages: the head meta, JSON-LD and share card of one listed bot. Unlisted, archived, removed or unknown bots get no preview. */
import type { Database } from "bun:sqlite";
import { findAgent } from "../api/agents.api.ts";
import { iconOf, toSummary } from "../api/agents.map.ts";
import type { Agent } from "../db/index.ts";
import { clip, pageTitle } from "./seo.title.ts";
import { botBody, notFoundBody } from "./seo.body.ts";
import type { PageMeta, Site } from "./seo.html.ts";
import type { OgCard } from "./seo.og.card.ts";

const DESCRIPTION_MAX = 160;

/** Short hash of what the share card shows; it is the `v` of the image URL, so a changed bot gets a new URL and the old one stays immutable. */
export const cardKey = (a: Agent, site: string): string =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify([site, a.title, a.summary, a.authorHandle, a.ratingAvg, a.ratingCount, a.iconKind, a.iconRef])).digest("hex").slice(0, 12);

/** Path of a bot's share image. */
export const botImagePath = (a: Agent, site: string): string => `/og/bots/${a.authorHandle.toLowerCase()}/${a.slug}.png?v=${cardKey(a, site)}`;

/** The card data for a bot; a PNG icon is read through `readIcon` (sha256 -> data URI, null when the file is gone). */
export async function botCard(a: Agent, siteName: string, readIcon: (sha: string) => Promise<string | null>): Promise<OgCard> {
  const icon = iconOf(a);
  const png = icon.kind === "png" ? await readIcon(icon.sha256) : null;
  return {
    siteName, title: a.title, summary: a.summary, author: a.authorHandle.toLowerCase(),
    rating: a.ratingCount > 0 ? { average: a.ratingAvg, count: a.ratingCount } : null,
    icon: png ? { kind: "png", dataUri: png } : { kind: "bot", id: icon.kind === "bot" ? icon.name : "default", color: icon.kind === "png" ? "slate" : icon.color },
  };
}

const UNAVAILABLE = (site: Site): PageMeta => ({ title: pageTitle("Bot not found", site.name), description: `This bot is not available on ${site.name}.`, noindex: true, status: 404, body: notFoundBody() });

/** Meta for `/market/{author}/{slug}`. */
export function botMeta(db: Database, site: Site, author: string, slug: string): PageMeta {
  const a = findAgent(db, author, slug);
  if (!a) return UNAVAILABLE(site);
  const s = toSummary(a);
  const path = `/market/${s.id}`;
  const description = clip(a.summary, DESCRIPTION_MAX);
  const image = `${site.origin}${botImagePath(a, site.name)}`;
  const ld = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: a.title, description, url: `${site.origin}${path}`, image,
    applicationCategory: "DeveloperApplication", operatingSystem: "Any", softwareVersion: a.latestVersion,
    author: { "@type": "Person", name: s.author.handle }, datePublished: a.createdAt, dateModified: a.updatedAt,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
    ...(a.ratingCount > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: Number(a.ratingAvg.toFixed(2)), ratingCount: a.ratingCount, bestRating: 5, worstRating: 1 } } : {}),
  };
  return {
    title: pageTitle(`${a.title} by @${s.author.handle}`, site.name), description, path,
    share: { image: botImagePath(a, site.name), alt: `${a.title}: ${clip(a.summary, 80)}` }, jsonLd: [ld], body: botBody(a),
  };
}
