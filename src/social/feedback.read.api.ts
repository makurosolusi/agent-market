/** Public social reads: reviews, comments, hirers, download sparkline and author pages (plan 5.1, D12). */
import type { Database } from "bun:sqlite";
import { dayOf, downloadStats, getUserByHandle, listAgents, listComments, listPublicHirers, listReviews } from "../db/index.ts";
import { toSummary } from "../api/agents.map.ts";
import { findAgent } from "../api/agents.api.ts";
import { CACHE, jsonEtag, notFound } from "../api/api.errors.ts";
import { isHandle, parseLimit } from "../api/api.params.ts";

export const SPARKLINE_DAYS = 30;
const DAY_MS = 86_400_000;

export type FeedbackKind = "reviews" | "comments" | "hirers" | "downloads";
export const isFeedbackKind = (s: string | undefined): s is FeedbackKind => s === "reviews" || s === "comments" || s === "hirers" || s === "downloads";

/** GET /v1/agents/{author}/{slug}/{reviews|comments|hirers|downloads}; lists take `?cursor=&limit=`. */
export function feedbackApi(req: Request, db: Database, author: string, slug: string, kind: FeedbackKind): Response {
  const agent = findAgent(db, author, slug);
  if (!agent) return notFound(`No agent ${author}/${slug}`);
  if (kind === "downloads") return jsonEtag(req, sparkline(db, agent.id), CACHE.list);

  const sp = new URL(req.url).searchParams;
  const lim = parseLimit(sp.get("limit"));
  if (lim instanceof Response) return lim;
  const o = { cursor: sp.get("cursor"), limit: lim.limit };
  if (kind === "reviews") {
    const p = listReviews(db, agent.id, o);
    return jsonEtag(req, { items: p.items.map((r) => ({ id: String(r.id), author: { handle: r.handle }, rating: r.rating, body: r.body, version: r.version, hired: r.hired, createdAt: r.createdAt, updatedAt: r.updatedAt })), nextCursor: p.nextCursor }, CACHE.list);
  }
  if (kind === "comments") {
    const p = listComments(db, agent.id, o);
    return jsonEtag(req, { items: p.items.map((c) => ({ id: String(c.id), author: { handle: c.handle }, body: c.body, parentId: c.parentId === null ? null : String(c.parentId), createdAt: c.createdAt, editedAt: c.editedAt })), nextCursor: p.nextCursor }, CACHE.list);
  }
  const p = listPublicHirers(db, agent.id, o);
  return jsonEtag(req, { items: p.items.map((h) => ({ handle: h.handle, displayName: h.displayName, avatarUrl: h.avatarUrl, version: h.version, lastAt: h.lastAt })), nextCursor: p.nextCursor }, CACHE.list);
}

/** Total, per-version installs and exactly SPARKLINE_DAYS daily points (oldest first, zero-filled, UTC days). */
function sparkline(db: Database, agentId: number) {
  const s = downloadStats(db, agentId, SPARKLINE_DAYS);
  const byDay = new Map(s.daily.map((d) => [d.day, d.installs]));
  const today = Date.now();
  const daily = Array.from({ length: SPARKLINE_DAYS }, (_, i) => {
    const day = dayOf(new Date(today - (SPARKLINE_DAYS - 1 - i) * DAY_MS));
    return { day, installs: byDay.get(day) ?? 0 };
  });
  return { total: s.total, daily, perVersion: s.perVersion };
}

/** GET /v1/authors/{handle}: public profile plus their listed agents (paginated). Banned or unknown authors are 404. */
export function authorApi(req: Request, db: Database, handle: string): Response {
  const u = isHandle(handle) ? getUserByHandle(db, handle) : null;
  if (!u || u.bannedAt) return notFound(`No author ${handle}`);
  const sp = new URL(req.url).searchParams;
  const lim = parseLimit(sp.get("limit"));
  if (lim instanceof Response) return lim;
  const page = listAgents(db, { authorHandle: u.handle, cursor: sp.get("cursor"), limit: lim.limit });
  return jsonEtag(req, {
    handle: u.handle, displayName: u.displayName, avatarUrl: u.avatarUrl, verified: u.verifiedAt !== null, joinedAt: u.createdAt,
    agents: { items: page.items.map(toSummary), nextCursor: page.nextCursor },
  }, CACHE.list);
}
