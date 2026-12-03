/** Moderator routes under /v1/admin (queue + moderation log). Handler module: returns null for paths it does not own. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { isAdmin } from "../auth/roles.ts";
import type { Database } from "bun:sqlite";
import { approveQueueItem, CursorError, listModerationLog, listOpenReports, listPendingDetailed, rejectQueueItem, resolveReport } from "../db/index.ts";
import { fail, readBody, type PublishDeps } from "./publish.http.ts";

const REASON_MAX = 500;
const ROUTE = /^\/v1\/admin\/(queue|moderation-log|reports)(?:\/(\d+)\/(approve|reject|resolve))?$/;

/**
 * GET /v1/admin/reports, POST /v1/admin/reports/{id}/resolve {outcome: "actioned"|"dismissed"},
 * GET /v1/admin/queue, POST /v1/admin/queue/{id}/approve, POST /v1/admin/queue/{id}/reject {reason}, GET /v1/admin/moderation-log.
 * Moderator or admin only; every decision lands in moderation_log (written by the db layer).
 */
export async function handleAdmin(req: Request, d: PublishDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = ROUTE.exec(path);
  if (!m) return null;
  const [, what, id, action] = m;
  const isRead = what === "moderation-log" || !id;
  if (!isRead && (what === "reports") !== (action === "resolve")) return null;
  if (isRead !== (req.method === "GET")) return fail(405, "method_not_allowed", "Method not allowed");

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  if (!isAdmin(p.user)) return fail(403, "forbidden", "Moderator role required");

  if (isRead) {
    const u = new URL(req.url).searchParams;
    const o = { cursor: u.get("cursor"), limit: u.has("limit") ? Number(u.get("limit")) : undefined, action: u.get("action") };
    try {
      return Response.json(what === "queue" ? listQueue(d, o) : what === "reports" ? listReports(d.db, o) : listModerationLog(d.db, o));
    } catch (e) {
      if (e instanceof CursorError) return fail(400, "bad_cursor", "invalid cursor", { field: "cursor" });
      throw e;
    }
  }

  const itemId = Number(id);
  try {
    if (action === "resolve") {
      const body = await readBody(req);
      if (body instanceof Response) return body;
      if (body.outcome !== "actioned" && body.outcome !== "dismissed") return fail(400, "bad_field", 'outcome must be "actioned" or "dismissed"', { field: "outcome" });
      resolveReport(d.db, itemId, p.user.id, body.outcome);
    } else if (action === "approve") approveQueueItem(d.db, itemId, p.user.id);
    else {
      const body = await readBody(req);
      if (body instanceof Response) return body;
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!reason || reason.length > REASON_MAX) return fail(400, "bad_field", `reason 1-${REASON_MAX} chars`, { field: "reason" });
      rejectQueueItem(d.db, itemId, p.user.id, reason);
    }
  } catch (e) {
    const msg = (e as Error).message;
    return fail(/not found/.test(msg) ? 404 : 409, /not found/.test(msg) ? "not_found" : "already_decided", msg);
  }
  return new Response(null, { status: 204 });
}

/** Pending items with a readable agent id, version and the scan/lint evidence a moderator needs (one join query). */
function listQueue(d: PublishDeps, o: { cursor: string | null; limit?: number }) {
  const page = listPendingDetailed(d.db, o);
  return { items: page.items.map(({ scan, ...q }) => ({ ...q, scan: scan ? JSON.parse(scan) : null })), nextCursor: page.nextCursor };
}

/** Open reports with a readable `target` (agent "a/s", version "a/s@v", review/comment "a/s#id", user handle), labelled in the same query. */
function listReports(db: Database, o: { cursor: string | null; limit?: number }) {
  const page = listOpenReports(db, o);
  if (!page.items.length) return page;
  const agentLabel = "(SELECT u.handle || '/' || a.slug FROM agents a JOIN users u ON u.id = a.author_id WHERE a.id = %)";
  const rows = db.query(
    `SELECT r.id,
       CASE r.target_kind
         WHEN 'agent' THEN ${agentLabel.replace("%", "r.target_id")}
         WHEN 'version' THEN (SELECT u.handle || '/' || a.slug || '@' || v.version FROM agent_versions v JOIN agents a ON a.id = v.agent_id JOIN users u ON u.id = a.author_id WHERE v.id = r.target_id)
         WHEN 'review' THEN (SELECT ${agentLabel.replace("%", "x.agent_id")} || '#' || x.id FROM reviews x WHERE x.id = r.target_id)
         WHEN 'comment' THEN (SELECT ${agentLabel.replace("%", "x.agent_id")} || '#' || x.id FROM comments x WHERE x.id = r.target_id)
         WHEN 'user' THEN (SELECT handle FROM users WHERE id = r.target_id)
       END AS target
     FROM reports r WHERE r.id IN (${page.items.map(() => "?").join(",")})`,
  ).all(...page.items.map((r) => r.id)) as { id: number; target: string | null }[];
  const label = new Map(rows.map((r) => [r.id, r.target]));
  return { ...page, items: page.items.map((r) => ({ ...r, target: label.get(r.id) ?? null })) };
}
