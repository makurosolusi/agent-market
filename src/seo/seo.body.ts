/** Server-rendered fallback for `#root`: the same facts the page shows, as plain semantic HTML. The client replaces it on load (createRoot, not hydrate). */
import type { Database } from "bun:sqlite";
import { listAgents, type Agent, type PackRow } from "../db/index.ts";
import { esc, type Site } from "./seo.html.ts";

/** Bots linked from the home fallback; keeps the page small. */
const HOME_LINKS = 12;

const link = (href: string, text: string): string => `<a href="${esc(href)}">${esc(text)}</a>`;
const nav = (): string => `<nav aria-label="Main">${[link("/", "Home"), link("/market", "Market"), link("/divisions", "Divisions"), link("/about", "About")].join(" ")}</nav>`;
const facts = (rows: [string, string][]): string => `<dl>${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const authorLink = (handle: string): string => link(`/market?q=${encodeURIComponent(handle)}`, `@${handle}`);
const tagList = (tags: string[]): string => tags.map(esc).join(", ");

/** `<main>` with the page's h1 and the given inner HTML, behind the site nav. */
const page = (h1: string, inner: string): string => `${nav()}<main><h1>${esc(h1)}</h1>${inner}</main>`;

/** Plain page: heading and description (about, market, divisions, faces, app areas). */
export const textBody = (h1: string, description: string): string => page(h1, `<p>${esc(description)}</p>`);

/** Home: tagline and links to the most downloaded bots. */
export function homeBody(db: Database, site: Site, description: string): string {
  const items = listAgents(db, { limit: HOME_LINKS }).items
    .map((a) => `<li>${link(`/market/${a.authorHandle.toLowerCase()}/${a.slug}`, a.title)}: ${esc(a.summary)}</li>`).join("");
  return page(site.name, `<p>${esc(description)}</p>${items ? `<h2>Popular bots</h2><ul>${items}</ul>` : ""}<p>${link("/market", "Browse all bots")}</p>`);
}

/** Bot detail: title, summary, key facts and links back to the market and the author. */
export const botBody = (a: Agent): string => page(a.title, `<p>${esc(a.summary)}</p>${facts([
  ["Author", authorLink(a.authorHandle.toLowerCase())], ["Version", esc(a.latestVersion ?? "")], ["Category", esc(a.category)], ["Tags", tagList(a.tags)],
])}<p>${link("/market", "Back to the market")}</p>`);

/** Division detail: name, purpose, key facts and links back to the divisions and the author. */
export const packBody = (p: PackRow): string => page(p.name, `<p>${esc(p.purpose)}</p>${facts([
  ["Author", authorLink(p.authorHandle)], ["Version", esc(p.latestVersion ?? "")], ["Members", `${p.members} ${p.members === 1 ? "bot" : "bots"}`], ["Tags", tagList(p.tags)],
])}<p>${link("/divisions", "Back to all divisions")}</p>`);

/** Fallback of a 404 page. */
export const notFoundBody = (): string => page("Page not found", `<p>This page does not exist.</p><p>${link("/market", "Browse the market")}</p>`);
