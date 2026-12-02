/** Moderator routes under /v1/admin (queue + moderation log). Handler module: returns null for paths it does not own. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { approveQueueItem, CursorError, listModerationLog, listPending, rejectQueueItem } from "../db/index.ts";
import { fail, readBody, type PublishDeps } from "./publish.http.ts";

const REASON_MAX = 500;
const ROUTE = /^\/v1\/admin\/(queue|moderation-log)(?:\/(\d+)\/(approve|reject))?$/;

/**
 * GET /v1/admin/queue, POST /v1/admin/queue/{id}/approve, POST /v1/admin/queue/{id}/reject {reason}, GET /v1/admin/moderation-log.
 * Moderator or admin only; every decision lands in moderation_log (written by the db layer).
 */
export async function handleAdmin(req: Request, d: PublishDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = ROUTE.exec(path);
  if (!m) return null;
  const [, what, id, action] = m;
  const isRead = what === "moderation-log" || !id;
  if (isRead !== (req.method === "GET")) return fail(405, "method_not_allowed", "Method not allowed");

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  if (p.user.role !== "moderator" && p.user.role !== "admin") return fail(403, "forbidden", "Moderator role required");

  if (isRead) {
    const u = new URL(req.url).searchParams;
    const o = { cursor: u.get("cursor"), limit: u.has("limit") ? Number(u.get("limit")) : undefined };
    try {
      return Response.json(what === "queue" ? listQueue(d, o) : listModerationLog(d.db, o));
    } catch (e) {
      if (e instanceof CursorError) return fail(400, "bad_cursor", "invalid cursor", { field: "cursor" });
      throw e;
    }
  }

  const itemId = Number(id);
  try {
    if (action === "approve") approveQueueItem(d.db, itemId, p.user.id);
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

/** Pending items with a readable agent id, version and the scan/lint evidence a moderator needs. */
function listQueue(d: PublishDeps, o: { cursor: string | null; limit?: number }) {
  const page = listPending(d.db, o);
  const items = page.items.map((q) => {
    const row = d.db.query(
      `SELECT u.handle || '/' || a.slug AS agent, v.version, v.scan_result AS scan FROM agents a JOIN users u ON u.id = a.author_id
       LEFT JOIN agent_versions v ON v.id = ? WHERE a.id = ?`,
    ).get(q.versionId, q.agentId) as { agent: string; version: string | null; scan: string | null } | null;
    return { ...q, agent: row?.agent ?? null, version: row?.version ?? null, scan: row?.scan ? JSON.parse(row.scan) : null };
  });
  return { items, nextCursor: page.nextCursor };
}
