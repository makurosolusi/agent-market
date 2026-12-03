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
export function logModeration(db: Database, e: { actorId: number | null; action: string; targetKind: string; targetId: number; reason?: string | null }): void {
  db.query("INSERT INTO moderation_log (actor_id, action, target_kind, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    e.actorId, e.action, e.targetKind, e.targetId, e.reason ?? null, nowIso(),
  );
}

export function listModerationLog(db: Database, o: { cursor?: string | null; limit?: number } = {}): Page<ModerationEntry> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT id, actor_id AS actorId, action, target_kind AS targetKind, target_id AS targetId, reason, created_at AS createdAt
     FROM moderation_log WHERE id < ? ORDER BY id DESC LIMIT ?`,
  ).all(c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, limit + 1) as ModerationEntry[];
  return toPage(rows, limit, (r) => [r.id]);
}

/** Who made the latest status change (list, unlist, remove) on a pack, or null when none is logged. */
export function lastPackStatusActor(db: Database, packId: number): number | null {
  const r = db.query("SELECT actor_id AS a FROM moderation_log WHERE target_kind = 'pack' AND target_id = ? AND action IN ('pack.listed','pack.unlisted','pack.removed') ORDER BY id DESC LIMIT 1").get(packId) as { a: number | null } | null;
  return r?.a ?? null;
}
