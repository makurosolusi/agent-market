import type { Database } from "bun:sqlite";
import { setAgentStatus } from "./agents.repository.ts";
import { currentSeq, nextSeq, nowIso } from "./db.open.ts";
import { logModeration } from "./moderation.repository.ts";

export interface IndexSnapshot {
  etag: string;
  changed: { id: string; latestVersion: string; updatedAt: string }[];
  revoked: { id: string; version: string | null; reason: string; at: string }[];
}

/** Yank one version (author or moderator): it stays downloadable but clients see it in `revoked`. */
export function yankVersion(db: Database, p: { agentId: number; version: string; actorId: number; reason: string }): void {
  db.transaction(() => {
    const row = db.query("SELECT id, yanked_at FROM agent_versions WHERE agent_id = ? AND version = ?").get(p.agentId, p.version) as { id: number; yanked_at: string | null } | null;
    if (!row) throw new Error(`yankVersion: version ${p.version} of agent ${p.agentId} not found`);
    if (row.yanked_at) return;
    const at = nowIso();
    db.query("UPDATE agent_versions SET yanked_at = ?, yank_reason = ? WHERE id = ?").run(at, p.reason, row.id);
    db.query("INSERT INTO revocations (agent_id, version, reason, at, seq) VALUES (?, ?, ?, ?, ?)").run(p.agentId, p.version, p.reason, at, nextSeq(db));
    logModeration(db, { actorId: p.actorId, action: "yank", targetKind: "version", targetId: row.id, reason: p.reason });
  })();
}

/** Revoke every version of an agent (version = null in the index) and remove it from listings. */
export function revokeAgent(db: Database, p: { agentId: number; actorId: number; reason: string }): void {
  db.transaction(() => {
    db.query("INSERT INTO revocations (agent_id, version, reason, at, seq) VALUES (?, NULL, ?, ?, ?)").run(p.agentId, p.reason, nowIso(), nextSeq(db));
    setAgentStatus(db, p.agentId, "removed");
    logModeration(db, { actorId: p.actorId, action: "revoke-agent", targetKind: "agent", targetId: p.agentId, reason: p.reason });
  })();
}

/** Backing data for GET /v1/index: etag = change counter; `since` filters `changed` only; `revoked` is always complete. */
export function getIndex(db: Database, since?: string | null): IndexSnapshot {
  const s = since && /^\d+$/.test(since) ? Number(since) : 0;
  const changed = db.query(
    `SELECT u.handle || '/' || a.slug AS id, a.latest_version AS latestVersion, a.updated_at AS updatedAt
     FROM agents a JOIN users u ON u.id = a.author_id
     WHERE a.status = 'listed' AND NOT EXISTS (SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = a.id AND l.archived_at IS NOT NULL) AND a.latest_version IS NOT NULL AND a.change_seq > ? ORDER BY a.change_seq`,
  ).all(s) as IndexSnapshot["changed"];
  const revoked = db.query(
    `SELECT u.handle || '/' || a.slug AS id, r.version, r.reason, r.at
     FROM revocations r JOIN agents a ON a.id = r.agent_id JOIN users u ON u.id = a.author_id ORDER BY r.id`,
  ).all() as IndexSnapshot["revoked"];
  return { etag: String(currentSeq(db)), changed, revoked };
}
