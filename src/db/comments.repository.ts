import type { Database } from "bun:sqlite";
import { nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";
import { MAX_TEXT_CHARS } from "./reviews.repository.ts";

export interface Comment {
  id: number;
  agentId: number;
  /** null after the author deleted their account. */
  userId: number | null;
  handle: string;
  parentId: number | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
}

/** Add a comment; replies are one level deep (parent must be a top-level comment of the same agent). */
export function addComment(db: Database, p: { agentId: number; userId: number; body: string; parentId?: number | null }): number {
  const body = p.body.trim();
  if (!body || body.length > MAX_TEXT_CHARS) throw new RangeError(`comment body must be 1-${MAX_TEXT_CHARS} chars`);
  if (p.parentId != null) {
    const parent = db.query("SELECT agent_id, parent_id FROM comments WHERE id = ?").get(p.parentId) as { agent_id: number; parent_id: number | null } | null;
    if (!parent || parent.agent_id !== p.agentId) throw new Error(`addComment: parent ${p.parentId} not found on agent ${p.agentId}`);
    if (parent.parent_id != null) throw new Error("addComment: replies are limited to one level");
  }
  return Number(db.query("INSERT INTO comments (agent_id, user_id, parent_id, body, created_at) VALUES (?, ?, ?, ?, ?)").run(p.agentId, p.userId, p.parentId ?? null, body, nowIso()).lastInsertRowid);
}

/** Author-only edit; returns false when the comment is not the user's. */
export function editComment(db: Database, commentId: number, userId: number, body: string): boolean {
  const text = body.trim();
  if (!text || text.length > MAX_TEXT_CHARS) throw new RangeError(`comment body must be 1-${MAX_TEXT_CHARS} chars`);
  return db.query("UPDATE comments SET body = ?, edited_at = ? WHERE id = ? AND user_id = ? AND hidden_at IS NULL").run(text, nowIso(), commentId, userId).changes === 1;
}

export function setCommentHidden(db: Database, commentId: number, hidden: boolean): void {
  db.query("UPDATE comments SET hidden_at = ? WHERE id = ?").run(hidden ? nowIso() : null, commentId);
}

/** Visible comments (top-level and replies, flat with parentId), newest first. */
export function listComments(db: Database, agentId: number, o: { cursor?: string | null; limit?: number } = {}): Page<Comment> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT c.id, c.agent_id AS agentId, c.user_id AS userId, COALESCE(u.handle, 'deleted user') AS handle, c.parent_id AS parentId, c.body, c.created_at AS createdAt, c.edited_at AS editedAt
     FROM comments c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.agent_id = ? AND c.hidden_at IS NULL AND c.id < ? ORDER BY c.id DESC LIMIT ?`,
  ).all(agentId, c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, limit + 1) as Comment[];
  return toPage(rows, limit, (r) => [r.id]);
}
