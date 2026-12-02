import type { Database } from "bun:sqlite";
import { getAgentById, setAgentStatus, touchAgent } from "./agents.repository.ts";
import { nextSeq, nowIso } from "./db.open.ts";
import { logModeration } from "./moderation.repository.ts";

/** How long a deleted bot keeps its slug (and can be restored by an admin). */
export const DELETE_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
/** Revocation reasons written by a delete; restore removes exactly these rows. */
export const DELETE_REASONS = ["deleted by author", "deleted by an admin"] as const;

const setArchived = (db: Database, agentId: number, actorId: number, on: boolean): void => {
  db.transaction(() => {
    db.query("INSERT INTO agent_lifecycle (agent_id, archived_at) VALUES (?, ?) ON CONFLICT (agent_id) DO UPDATE SET archived_at = excluded.archived_at").run(agentId, on ? nowIso() : null);
    touchAgent(db, agentId);
    logModeration(db, { actorId, action: on ? "archive" : "unarchive", targetKind: "agent", targetId: agentId });
  })();
};
/** Hide a bot from browse/search/lists. Existing installs are NOT revoked: archive is not revoke. */
export const archiveAgent = (db: Database, agentId: number, actorId: number): void => setArchived(db, agentId, actorId, true);
export const unarchiveAgent = (db: Database, agentId: number, actorId: number): void => setArchived(db, agentId, actorId, false);

/** Soft delete: status "removed" (nothing is served) plus an all-versions revocation so clients tell the user. */
export function deleteAgent(db: Database, p: { agentId: number; actorId: number; byAuthor: boolean }): void {
  db.transaction(() => {
    const a = getAgentById(db, p.agentId);
    if (!a || a.status === "removed") throw new Error(`deleteAgent: agent ${p.agentId} not found or already removed`);
    const at = nowIso();
    const reason = DELETE_REASONS[p.byAuthor ? 0 : 1];
    db.query("INSERT INTO agent_lifecycle (agent_id, deleted_at, deleted_from) VALUES (?, ?, ?) ON CONFLICT (agent_id) DO UPDATE SET deleted_at = excluded.deleted_at, deleted_from = excluded.deleted_from").run(p.agentId, at, a.status);
    db.query("INSERT INTO revocations (agent_id, version, reason, at, seq) VALUES (?, NULL, ?, ?, ?)").run(p.agentId, reason, at, nextSeq(db));
    setAgentStatus(db, p.agentId, "removed");
    logModeration(db, { actorId: p.actorId, action: "delete", targetKind: "agent", targetId: p.agentId, reason });
  })();
}

const retained = (deletedAt: string, now: number): boolean => now - Date.parse(deletedAt) < DELETE_RETENTION_DAYS * DAY_MS;

/** Admin restore within the retention window: previous status back, delete revocation dropped. Returns false when not restorable. */
export function restoreAgent(db: Database, p: { agentId: number; actorId: number; now?: number }): boolean {
  return db.transaction((): boolean => {
    const a = getAgentById(db, p.agentId);
    const from = db.query("SELECT deleted_from AS f FROM agent_lifecycle WHERE agent_id = ?").get(p.agentId) as { f: string | null } | null;
    if (!a?.deletedAt || !from?.f || !retained(a.deletedAt, p.now ?? Date.now())) return false;
    db.query(`DELETE FROM revocations WHERE agent_id = ? AND version IS NULL AND reason IN (${DELETE_REASONS.map(() => "?").join(",")})`).run(p.agentId, ...DELETE_REASONS);
    db.query("UPDATE agent_lifecycle SET deleted_at = NULL, deleted_from = NULL WHERE agent_id = ?").run(p.agentId);
    setAgentStatus(db, p.agentId, from.f as "listed");
    logModeration(db, { actorId: p.actorId, action: "restore", targetKind: "agent", targetId: p.agentId });
    return true;
  })();
}

/**
 * Slug state for a new listing: "free", "taken" (live bot) or "reserved" (deleted within the window).
 * An expired reservation is released here by renaming the old row ("slug~id"; `~` is not kebab, so it cannot clash),
 * which also moves its revocation to the renamed id: clients have had the retention window to see it.
 */
export function slugState(db: Database, authorId: number, slug: string, now = Date.now()): "free" | "taken" | "reserved" {
  const r = db.query("SELECT a.id, l.deleted_at FROM agents a LEFT JOIN agent_lifecycle l ON l.agent_id = a.id WHERE a.author_id = ? AND a.slug = ?").get(authorId, slug) as { id: number; deleted_at: string | null } | null;
  if (!r) return "free";
  if (!r.deleted_at) return "taken";
  if (retained(r.deleted_at, now)) return "reserved";
  db.query("UPDATE agents SET slug = ? WHERE id = ?").run(`${slug}~${r.id}`, r.id);
  return "free";
}
