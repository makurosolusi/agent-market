import type { Database } from "bun:sqlite";
import type { AgentListResponse } from "../contract/contract.types.ts";
import { getAgent, getVersion, listAgents, listVersions, type Agent } from "../db/index.ts";
import { CACHE, jsonEtag, notFound } from "./api.errors.ts";
import { isHandle, isSlug, parseLimit, parseListQuery } from "./api.params.ts";
import { toDetail, toSummary, toVersionEntry } from "./agents.map.ts";

/** Statuses whose versions stay downloadable: unlisted agents (e.g. deleted author) keep serving installed users. */
const SERVABLE = new Set(["listed", "unlisted"]);

/** Agent addressed by `author/slug` in a path, or null (malformed, unknown, or not publicly visible). */
export function findAgent(db: Database, author: string, slug: string, opts: { servable?: boolean } = {}): Agent | null {
  if (!isHandle(author) || !isSlug(slug)) return null;
  const a = getAgent(db, author, slug);
  if (!a || !a.latestVersion) return null;
  return a.status === "listed" || (opts.servable && SERVABLE.has(a.status)) ? a : null;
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

/** GET /v1/agents/{author}/{slug}; `?versionsCursor=` pages the version list. */
export function agentDetailApi(req: Request, db: Database, author: string, slug: string): Response {
  const a = findAgent(db, author, slug);
  if (!a) return notFound(`No agent ${author}/${slug}`);
  const sp = new URL(req.url).searchParams;
  const lim = parseLimit(sp.get("versionsLimit"), "versionsLimit");
  if (lim instanceof Response) return lim;
  const page = listVersions(db, a.id, { cursor: sp.get("versionsCursor"), limit: Math.min(lim.limit ?? 20, 20) });
  const latest = getVersion(db, a.id, a.latestVersion!);
  return jsonEtag(req, toDetail(a, latest, page.items.map(toVersionEntry), page.nextCursor), CACHE.list);
}
