import type { Database } from "bun:sqlite";
import { setAgentStatus, setLatestVersion } from "./agents.repository.ts";
import { nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";
import { logModeration } from "./moderation.repository.ts";

export interface QueueItem {
  id: number;
  agentId: number;
  versionId: number | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export function enqueueReview(db: Database, agentId: number, versionId: number | null, reason: string): number {
  const res = db.query("INSERT INTO review_queue (agent_id, version_id, reason, created_at) VALUES (?, ?, ?, ?)").run(agentId, versionId, reason, nowIso());
  return Number(res.lastInsertRowid);
}

/** Pending items, oldest first, for the moderator queue. */
export function listPending(db: Database, o: { cursor?: string | null; limit?: number } = {}): Page<QueueItem> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT id, agent_id AS agentId, version_id AS versionId, reason, status, created_at AS createdAt
     FROM review_queue WHERE status = 'pending' AND id > ? ORDER BY id ASC LIMIT ?`,
  ).all(c ? Number(c[0]) : 0, limit + 1) as QueueItem[];
  return toPage(rows, limit, (r) => [r.id]);
}

export interface PendingDetail extends QueueItem {
  agent: string | null;
  version: string | null;
  /** Raw scan_result JSON of the queued version. */
  scan: string | null;
}

/** Pending items with agent id, version and scan evidence in one query (no per-row lookups). */
export function listPendingDetailed(db: Database, o: { cursor?: string | null; limit?: number } = {}): Page<PendingDetail> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT q.id, q.agent_id AS agentId, q.version_id AS versionId, q.reason, q.status, q.created_at AS createdAt,
       u.handle || '/' || a.slug AS agent, v.version, v.scan_result AS scan
     FROM review_queue q JOIN agents a ON a.id = q.agent_id JOIN users u ON u.id = a.author_id LEFT JOIN agent_versions v ON v.id = q.version_id
     WHERE q.status = 'pending' AND q.id > ? ORDER BY q.id ASC LIMIT ?`,
  ).all(c ? Number(c[0]) : 0, limit + 1) as PendingDetail[];
  return toPage(rows, limit, (r) => [r.id]);
}

function pendingItem(db: Database, id: number): QueueItem & { version: string | null } {
  const r = db.query(
    `SELECT q.id, q.agent_id AS agentId, q.version_id AS versionId, q.reason, q.status, q.created_at AS createdAt, v.version
     FROM review_queue q LEFT JOIN agent_versions v ON v.id = q.version_id WHERE q.id = ?`,
  ).get(id) as (QueueItem & { version: string | null }) | null;
  if (!r) throw new Error(`review queue item ${id} not found`);
  if (r.status !== "pending") throw new Error(`review queue item ${id} already ${r.status}`);
  return r;
}

function decide(db: Database, id: number, status: "approved" | "rejected", actorId: number | null, note?: string): void {
  db.query("UPDATE review_queue SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(status, actorId, nowIso(), id);
  logModeration(db, { actorId, action: status === "approved" ? "approve" : "reject", targetKind: "queue", targetId: id, reason: note });
}

/** Approve: the queued version becomes visible, becomes latest, and the agent is listed. */
export function approveQueueItem(db: Database, id: number, actorId: number | null, note?: string): void {
  db.transaction(() => {
    const item = pendingItem(db, id);
    decide(db, id, "approved", actorId, note);
    if (item.version) setLatestVersion(db, item.agentId, item.version);
    setAgentStatus(db, item.agentId, "listed");
  })();
}

/** Reject: the queued version stays hidden; a never-listed agent goes back to draft. */
export function rejectQueueItem(db: Database, id: number, actorId: number, reason: string): void {
  db.transaction(() => {
    const item = pendingItem(db, id);
    decide(db, id, "rejected", actorId, reason);
    const st = (db.query("SELECT status FROM agents WHERE id = ?").get(item.agentId) as { status: string }).status;
    if (st === "review") setAgentStatus(db, item.agentId, "draft");
  })();
}

/**
 * Approves every pending item that waits only because of the review rule (first publishes, scan warn, MCP tool, reserved name).
 * Reports and items of an agent a moderator or its author unlisted stay queued. Idempotent; each approval is logged with `reason review-off`.
 * actorId null = the server itself (startup). Returns how many bots were published.
 */
export function approveReviewOnly(db: Database, actorId: number | null): number {
  const rows = db.query(
    `SELECT q.id FROM review_queue q JOIN agents a ON a.id = q.agent_id
     WHERE q.status = 'pending' AND q.version_id IS NOT NULL AND q.reason NOT LIKE '%reports:%' AND q.reason NOT LIKE '%agent-unlisted%' AND a.status IN ('draft', 'review', 'listed')
     ORDER BY q.id`,
  ).all() as { id: number }[];
  db.transaction(() => { for (const r of rows) approveQueueItem(db, r.id, actorId, "review-off"); })();
  return rows.length;
}
