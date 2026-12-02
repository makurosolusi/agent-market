import type { Database } from "bun:sqlite";
import type { AgentListResponse } from "../contract/contract.types.ts";
import { getAgent, getVersion, listAgents, listVersions, type Agent } from "../db/index.ts";
import { apiError, CACHE, jsonEtag, notFound } from "./api.errors.ts";
import { isHandle, isSlug, parseLimit, parseListQuery } from "./api.params.ts";
import { toDetail, toSummary, toVersionEntry } from "./agents.map.ts";

/** Statuses whose versions stay downloadable: unlisted agents (e.g. deleted author) keep serving installed users. */
const SERVABLE = new Set(["listed", "unlisted"]);

/** Agent addressed by `author/slug` in a path, or null (malformed, unknown, archived or not publicly visible). */
export function findAgent(db: Database, author: string, slug: string, opts: { servable?: boolean } = {}): Agent | null {
  if (!isHandle(author) || !isSlug(slug)) return null;
  const a = getAgent(db, author, slug);
  if (!a || !a.latestVersion) return null;
  return (a.status === "listed" && !a.archivedAt) || (opts.servable && SERVABLE.has(a.status)) ? a : null;
}

/** 410 for a bot its author (or an admin) deleted, so a client can tell "gone" from "never existed"; null otherwise. */
export function goneResponse(db: Database, author: string, slug: string): Response | null {
  const a = isHandle(author) && isSlug(slug) ? getAgent(db, author, slug) : null;
  return a?.deletedAt ? apiError(410, "deleted", `${author}/${slug} was deleted and is no longer served`) : null;
}

/** GET /v1/agents */
export function listAgentsApi(req: Request, db: Database): Response {
  const q = parseListQuery(new URL(req.url).searchParams);
  if (q instanceof Response) return q;
  const type = new URL(req.url).searchParams.get("type");
  const page = type && type !== "worker" ? { items: [], nextCursor: null } : listAgents(db, q);
  const body: AgentListResponse = { items: page.items.map(toSummary), nextCursor: page.nextCursor };
  return jsonEtag(req, body, CACHE.list);
}

/**
 * GET /v1/agents/{author}/{slug}; `?versionsCursor=` pages the version list. An archived bot answers 410 `archived`
 * (new hires refused) unless `canSeeArchived` says the caller is its owner or an admin; that view is private and carries `archivedAt`.
 */
export function agentDetailApi(req: Request, db: Database, author: string, slug: string, canSeeArchived: (a: Agent) => boolean = () => false): Response {
  const a = findAgent(db, author, slug, { servable: true });
  if (!a) return goneResponse(db, author, slug) ?? notFound(`No agent ${author}/${slug}`);
  const archived = a.archivedAt !== null;
  if (archived && !canSeeArchived(a)) return apiError(410, "archived", `${author}/${slug} is archived by its author and is not accepting new hires`);
  if (!archived && a.status !== "listed") return notFound(`No agent ${author}/${slug}`);
  const sp = new URL(req.url).searchParams;
  const lim = parseLimit(sp.get("versionsLimit"), "versionsLimit");
  if (lim instanceof Response) return lim;
  const page = listVersions(db, a.id, { cursor: sp.get("versionsCursor"), limit: Math.min(lim.limit ?? 20, 20) });
  const latest = getVersion(db, a.id, a.latestVersion!);
  return jsonEtag(req, toDetail(a, latest, page.items.map(toVersionEntry), page.nextCursor), archived ? "private, no-store" : CACHE.list);
}
