import type { Database } from "bun:sqlite";
import { touchAgent } from "./agents.repository.ts";
import { nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";

export const MAX_TEXT_CHARS = 2000;

export interface Review {
  id: number;
  agentId: number;
  /** null after the author deleted their account. */
  userId: number | null;
  handle: string;
  rating: number;
  body: string;
  version: string | null;
  hired: boolean;
  createdAt: string;
  updatedAt: string;
}

function recompute(db: Database, agentId: number): void {
  db.query(
    `UPDATE agents SET rating_count = (SELECT count(*) FROM reviews WHERE agent_id = ?1 AND hidden_at IS NULL),
       rating_avg = COALESCE((SELECT avg(rating) FROM reviews WHERE agent_id = ?1 AND hidden_at IS NULL), 0) WHERE id = ?1`,
  ).run(agentId);
}

/** One review per user per agent; a second call edits it. Validates rating 1-5 and body length. */
export function upsertReview(db: Database, p: { agentId: number; userId: number; rating: number; body?: string; version?: string | null }): void {
  const body = p.body ?? "";
  if (!Number.isInteger(p.rating) || p.rating < 1 || p.rating > 5) throw new RangeError("rating must be an integer 1-5");
  if (body.length > MAX_TEXT_CHARS) throw new RangeError(`review body exceeds ${MAX_TEXT_CHARS} chars`);
  const now = nowIso();
  db.transaction(() => {
    db.query(
      `INSERT INTO reviews (agent_id, user_id, rating, body, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(agent_id, user_id) DO UPDATE SET rating = excluded.rating, body = excluded.body, version = excluded.version, updated_at = excluded.updated_at`,
    ).run(p.agentId, p.userId, p.rating, body, p.version ?? null, now, now);
    recompute(db, p.agentId);
    touchAgent(db, p.agentId);
  })();
}

/** Moderator action; hidden reviews leave the rating. */
export function setReviewHidden(db: Database, reviewId: number, hidden: boolean): void {
  const r = db.query("SELECT agent_id FROM reviews WHERE id = ?").get(reviewId) as { agent_id: number } | null;
  if (!r) throw new Error(`setReviewHidden: review ${reviewId} not found`);
  db.transaction(() => {
    db.query("UPDATE reviews SET hidden_at = ? WHERE id = ?").run(hidden ? nowIso() : null, reviewId);
    recompute(db, r.agent_id);
  })();
}

/** Visible reviews, newest first; `hired` marks reviewers with a hires row. */
export function listReviews(db: Database, agentId: number, o: { cursor?: string | null; limit?: number } = {}): Page<Review> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT r.id, r.agent_id AS agentId, r.user_id AS userId, COALESCE(u.handle, 'deleted user') AS handle, r.rating, r.body, r.version,
       EXISTS (SELECT 1 FROM hires h WHERE h.user_id = r.user_id AND h.agent_id = r.agent_id) AS hired,
       r.created_at AS createdAt, r.updated_at AS updatedAt
     FROM reviews r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.agent_id = ? AND r.hidden_at IS NULL AND r.id < ? ORDER BY r.id DESC LIMIT ?`,
  ).all(agentId, c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, limit + 1) as (Omit<Review, "hired"> & { hired: number })[];
  return toPage(rows.map((r) => ({ ...r, hired: r.hired === 1 })), limit, (r) => [r.id]);
}
