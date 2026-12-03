import type { Database } from "bun:sqlite";
import { nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";

export interface ModerationEntry {
  id: number;
  actorId: number | null;
  action: string;
  targetKind: string;
  targetId: number;
  reason: string | null;
  createdAt: string;
}

/** Append one row to the append-only moderation log. */
export function logModeration(db: Database, e: { actorId: number | null; action: string; targetKind: string; targetId: number; reason?: string | null; at?: string }): void {
  db.query("INSERT INTO moderation_log (actor_id, action, target_kind, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    e.actorId, e.action, e.targetKind, e.targetId, e.reason ?? null, e.at ?? nowIso(),
  );
}

/** Rows with `action` about `targetId` created on the UTC `day` (YYYY-MM-DD). */
export const countModerationOnDay = (db: Database, action: string, targetId: number, day: string): number =>
  (db.query("SELECT COUNT(*) AS n FROM moderation_log WHERE action = ? AND target_id = ? AND substr(created_at, 1, 10) = ?").get(action, targetId, day) as { n: number }).n;

/** Assistant declines: kept for counting and /dev Logs, hidden from the moderation log unless asked for (`action`). */
export const ASSISTANT_DECLINE = "assistant.decline";

/** Newest first; `action` shows only that action, otherwise assistant declines are left out so admins are not flooded. */
export function listModerationLog(db: Database, o: { cursor?: string | null; limit?: number; action?: string | null } = {}): Page<ModerationEntry> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT id, actor_id AS actorId, action, target_kind AS targetKind, target_id AS targetId, reason, created_at AS createdAt
     FROM moderation_log WHERE id < ?1 AND (CASE WHEN ?2 IS NULL THEN action <> '${ASSISTANT_DECLINE}' ELSE action = ?2 END) ORDER BY id DESC LIMIT ?3`,
  ).all(c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, o.action ?? null, limit + 1) as ModerationEntry[];
  return toPage(rows, limit, (r) => [r.id]);
}

/** Who made the latest status change (list, unlist, remove) on a pack, or null when none is logged. */
export function lastPackStatusActor(db: Database, packId: number): number | null {
  const r = db.query("SELECT actor_id AS a FROM moderation_log WHERE target_kind = 'pack' AND target_id = ? AND action IN ('pack.listed','pack.unlisted','pack.removed') ORDER BY id DESC LIMIT 1").get(packId) as { a: number | null } | null;
  return r?.a ?? null;
}
