import type { Database } from "bun:sqlite";
import { getAgentById, setAgentStatus, setLatestVersion } from "./agents.repository.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";
import { enqueueReview } from "./queue.repository.ts";

/** D10: an author's first N published versions go through the review queue. */
export const REVIEWED_FIRST_PUBLISHES = 3;
const DEFAULT_VERSION_PAGE = 20;

export interface VersionMeta {
  id: number;
  agentId: number;
  version: string;
  sha256: string;
  size: number;
  tools: string[];
  requires: unknown;
  changelog: string;
  qualityScore: number | null;
  signature: string;
  keyId: string;
  yankedAt: string | null;
  yankReason: string | null;
  createdAt: string;
}
export interface StoredVersion extends VersionMeta {
  body: string;
  scanResult: unknown;
  lintResult: unknown;
}

export interface NewVersion {
  agentId: number;
  version: string;
  body: string;
  sha256: string;
  size: number;
  tools: string[];
  requires?: unknown;
  changelog?: string;
  scanResult?: unknown;
  lintResult?: unknown;
  qualityScore?: number | null;
  /** Manifest signature, made by the caller over createdAt + sha256 before insert. */
  signature: string;
  keyId: string;
  createdAt: string;
  /** Extra reasons that force review (scan warn, MCP tool, reserved name). */
  reviewReasons?: string[];
  /** Agent Skill files (content stored as the file body); sha256 and size are computed by the caller and signed in the manifest. */
  files?: { path: string; sha256: string; size: number; mode: string; body: string }[];
  /** Reasons that queue the version even when `requireReview` is false (code review). */
  forceReviewReasons?: string[];
  /** false = the market does not require review (or the author is staff): list at once, whatever the reasons. Default true. */
  requireReview?: boolean;
}

const META_COLS = "id, agent_id, version, sha256, size, tools, requires, changelog, quality_score, signature, key_id, yanked_at, yank_reason, created_at";
// Hidden = still waiting in (or rejected by) the review queue.
/** SQL condition on alias `v`: the version is not waiting in (or rejected by) the review queue. */
export const VISIBLE_VERSION = "NOT EXISTS (SELECT 1 FROM review_queue q WHERE q.version_id = v.id AND q.status <> 'approved')";

// rows come straight from SELECT; shape is fixed by the schema
const toMeta = (r: any): VersionMeta => ({
  id: r.id, agentId: r.agent_id, version: r.version, sha256: r.sha256, size: r.size, tools: JSON.parse(r.tools),
  requires: JSON.parse(r.requires), changelog: r.changelog ?? "", qualityScore: r.quality_score, signature: r.signature,
  keyId: r.key_id, yankedAt: r.yanked_at, yankReason: r.yank_reason, createdAt: r.created_at,
});
const toStored = (r: any): StoredVersion => ({
  ...toMeta(r), body: r.body, scanResult: r.scan_result ? JSON.parse(r.scan_result) : null, lintResult: r.lint_result ? JSON.parse(r.lint_result) : null,
});

/** One version incl. body. Hidden (queued/rejected) versions only with includeHidden. */
export function getVersion(db: Database, agentId: number, version: string, includeHidden = false): StoredVersion | null {
  const r = db.query(`SELECT v.* FROM agent_versions v WHERE v.agent_id = ? AND v.version = ? ${includeHidden ? "" : `AND ${VISIBLE_VERSION}`}`).get(agentId, version);
  return r ? toStored(r) : null;
}

/** Versions newest first (no body); keyset-paginated, default 20, max 50. */
export function listVersions(db: Database, agentId: number, o: { cursor?: string | null; limit?: number; includeHidden?: boolean } = {}): Page<VersionMeta> {
  const limit = clampLimit(o.limit ?? DEFAULT_VERSION_PAGE);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT ${META_COLS} FROM agent_versions v WHERE v.agent_id = ? AND v.id < ? ${o.includeHidden ? "" : `AND ${VISIBLE_VERSION}`} ORDER BY v.id DESC LIMIT ?`,
  ).all(agentId, c ? Number(c[0]) : Number.MAX_SAFE_INTEGER, limit + 1);
  return toPage(rows.map(toMeta), limit, (v) => [v.id]);
}

export function countVersionsByAuthor(db: Database, authorId: number): number {
  return (db.query("SELECT count(*) AS n FROM agent_versions v JOIN agents a ON a.id = v.agent_id WHERE a.author_id = ?").get(authorId) as { n: number }).n;
}

export interface PublishResult {
  version: StoredVersion;
  queued: boolean;
  reasons: string[];
}

/**
 * Insert an immutable version and decide its visibility in one transaction.
 * Queued (D10 first 3 publishes, caller reasons, or agent not listable) -> hidden until approved;
 * otherwise it becomes latest and the agent is listed. Throws on a duplicate version or a removed agent.
 */
export function publishVersion(db: Database, v: NewVersion): PublishResult {
  return db.transaction((): PublishResult => {
    const agent = getAgentById(db, v.agentId);
    if (!agent) throw new Error(`publishVersion: agent ${v.agentId} not found`);
    if (agent.status === "removed") throw new Error(`publishVersion: agent ${v.agentId} is removed`);
    const reasons = v.requireReview === false ? [...(v.forceReviewReasons ?? [])] : [...(v.reviewReasons ?? []), ...(v.forceReviewReasons ?? [])];
    if (v.requireReview !== false) {
      if (countVersionsByAuthor(db, agent.authorId) < REVIEWED_FIRST_PUBLISHES) reasons.push("first-publishes");
      if (agent.status === "unlisted" || agent.status === "review") reasons.push(`agent-${agent.status}`);
    }

    const json = (x: unknown) => (x == null ? null : JSON.stringify(x));
    const res = db.query(
      `INSERT INTO agent_versions (agent_id, version, body, sha256, size, tools, requires, changelog, scan_result, lint_result, quality_score, signature, key_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(v.agentId, v.version, v.body, v.sha256, v.size, JSON.stringify(v.tools), JSON.stringify(v.requires ?? {}), v.changelog ?? "", json(v.scanResult), json(v.lintResult), v.qualityScore ?? null, v.signature, v.keyId, v.createdAt);
    const versionId = Number(res.lastInsertRowid);
    for (const f of v.files ?? []) {
      db.query("INSERT INTO agent_version_files (version_id, path, sha256, size, mode, body) VALUES (?, ?, ?, ?, ?, ?)").run(versionId, f.path, f.sha256, f.size, f.mode, f.body);
    }
    // the handle is part of the public author/slug id, so it freezes at the first published version
    db.query("UPDATE users SET handle_locked_at = COALESCE(handle_locked_at, ?) WHERE id = ?").run(v.createdAt, agent.authorId);

    if (reasons.length) {
      enqueueReview(db, v.agentId, versionId, reasons.join(","));
      if (agent.status === "draft") setAgentStatus(db, v.agentId, "review");
    } else {
      setLatestVersion(db, v.agentId, v.version);
      if (agent.status === "draft" || agent.status === "review") setAgentStatus(db, v.agentId, "listed");
    }
    return { version: getVersion(db, v.agentId, v.version, true)!, queued: reasons.length > 0, reasons: [...new Set(reasons)] };
  })();
}
