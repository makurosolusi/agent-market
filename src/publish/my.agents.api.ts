/** GET /v1/me/agents: the signed-in author's own agents in every status (the public list only shows listed ones) with their versions. */
import type { Database } from "bun:sqlite";
import type { AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { isAdmin } from "../auth/roles.ts";
import { iconOf, toDetail, toVersionEntry } from "../api/agents.map.ts";
import { isHandle, isSlug } from "../api/api.params.ts";
import { getAgent, getFilesByVersion, listVersions } from "../db/index.ts";
import { fail } from "./publish.http.ts";

const MAX_AGENTS = 50;

export interface MyAgentsDeps { db: Database; cfg: AuthConfig; store: AuthStore; now: () => number }

interface AgentRow { id: number; slug: string; title: string; status: string; latestVersion: string | null; archivedAt: string | null; downloads: number; updatedAt: string; iconKind: "curated" | "png"; iconRef: string; ratingAvg: number; ratingCount: number }
interface VersionRow { agentId: number; version: string; createdAt: string; yankedAt: string | null; yankReason: string | null; review: string | null }

/**
 * GET /v1/me/agents/{author}/{slug}: the editor's read for the owner (or an admin): the listing and the newest version, queued or
 * in review included, which the public API hides. Never counts as a download or a hire.
 */
function myAgentApi(req: Request, d: MyAgentsDeps, author: string, slug: string): Response {
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  const a = isHandle(author) && isSlug(slug) ? getAgent(d.db, author, slug) : null;
  if (!a || a.status === "removed") return fail(404, "not_found", `No agent ${author}/${slug}`);
  if (a.deletedAt) return fail(410, "deleted", `${author}/${slug} was deleted`);
  if (a.authorId !== p.user.id && !isAdmin(p.user)) return fail(403, "forbidden", "Only the author can read this");
  const page = listVersions(d.db, a.id, { limit: 20, includeHidden: true });
  const newest = page.items[0];
  if (!newest) return fail(404, "not_found", `${author}/${slug} has no version yet`);
  const body = (d.db.query("SELECT body FROM agent_versions WHERE id = ?").get(newest.id) as { body: string }).body;
  const review = (d.db.query("SELECT status FROM review_queue WHERE version_id = ?").get(newest.id) as { status: string } | null)?.status ?? null;
  const files = getFilesByVersion(d.db, page.items.map((v) => v.id));
  const detail = toDetail({ ...a, latestVersion: newest.version, latestTools: newest.tools }, { ...newest, body, scanResult: null, lintResult: null }, page.items.map((v) => toVersionEntry(v, files.get(v.id))), page.nextCursor, files.get(newest.id));
  return Response.json({ agent: detail, agentMd: body, review, status: a.status }, { headers: { "Cache-Control": "private, no-store" } });
}

export function handleMyAgents(req: Request, d: MyAgentsDeps): Response | null {
  const one = /^\/v1\/me\/agents\/([^/]+)\/([^/]+)$/.exec(new URL(req.url).pathname);
  if (one) return req.method === "GET" ? myAgentApi(req, d, one[1]!, one[2]!) : fail(405, "method_not_allowed", "Method not allowed");
  if (new URL(req.url).pathname !== "/v1/me/agents") return null;
  if (req.method !== "GET") return fail(405, "method_not_allowed", "Method not allowed");
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  const agents = d.db.query(
    `SELECT id, slug, title, status, latest_version AS latestVersion, (SELECT archived_at FROM agent_lifecycle l WHERE l.agent_id = agents.id) AS archivedAt, downloads_total AS downloads, updated_at AS updatedAt, icon_kind AS iconKind, icon_ref AS iconRef, rating_avg AS ratingAvg, rating_count AS ratingCount FROM agents WHERE author_id = ? AND status != 'removed' ORDER BY updated_at DESC, id DESC LIMIT ?`,
  ).all(p.user.id, MAX_AGENTS) as AgentRow[];
  // One query for all versions; `review` is the queue state ("pending" = hidden until a moderator approves).
  const versions = agents.length ? d.db.query(
    `SELECT v.agent_id AS agentId, v.version, v.created_at AS createdAt, v.yanked_at AS yankedAt, v.yank_reason AS yankReason, q.status AS review
     FROM agent_versions v LEFT JOIN review_queue q ON q.version_id = v.id
     WHERE v.agent_id IN (${agents.map(() => "?").join(",")}) ORDER BY v.id DESC`,
  ).all(...agents.map((a) => a.id)) as VersionRow[] : [];
  // ponytail: hires has no agent_id index, so this scans it once per request; add hires(agent_id) when the table grows large.
  const hireRows = agents.length ? d.db.query(
    `SELECT agent_id AS agentId, count(*) AS n FROM hires WHERE agent_id IN (${agents.map(() => "?").join(",")}) GROUP BY agent_id`,
  ).all(...agents.map((a) => a.id)) as { agentId: number; n: number }[] : [];
  const hires = new Map(hireRows.map((h) => [h.agentId, h.n]));
  return Response.json({
    items: agents.map((a) => ({
      id: `${p.user.handle}/${a.slug}`, title: a.title, status: a.status, latestVersion: a.latestVersion, archivedAt: a.archivedAt, downloads: a.downloads, updatedAt: a.updatedAt,
      icon: iconOf(a), rating: { average: a.ratingCount ? a.ratingAvg : null, count: a.ratingCount }, hires: hires.get(a.id) ?? 0,
      versions: versions.filter((v) => v.agentId === a.id).map((v) => ({ version: v.version, createdAt: v.createdAt, yanked: v.yankedAt ? { at: v.yankedAt, reason: v.yankReason ?? "" } : null, review: v.review })),
    })),
  });
}
