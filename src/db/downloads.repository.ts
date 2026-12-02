import type { Database } from "bun:sqlite";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";
import { dayOf, nowIso } from "./db.open.ts";

/** download_seen rows older than this many days are deleted (privacy: dedupe window only). */
export const SEEN_RETENTION_DAYS = 30;

const sha256Hex = (s: string): string => new Bun.CryptoHasher("sha256").update(s).digest("hex");

/**
 * Count one file fetch. `installId` (client-generated, optional) is hashed before storage; the same
 * install id counts once per agent+version+day. No IP is accepted or stored.
 * Returns true when this call added a new unique install.
 */
export function recordDownload(db: Database, p: { agentId: number; version: string; installId?: string | null; day?: string }): boolean {
  const day = p.day ?? dayOf();
  return db.transaction(() => {
    let isNew = false;
    if (p.installId) {
      isNew = db.query("INSERT OR IGNORE INTO download_seen (day, agent_id, version, install_hash) VALUES (?, ?, ?, ?)").run(day, p.agentId, p.version, sha256Hex(p.installId)).changes === 1;
    }
    db.query(
      `INSERT INTO downloads_daily (agent_id, version, day, installs, fetches) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(agent_id, version, day) DO UPDATE SET installs = installs + excluded.installs, fetches = fetches + 1`,
    ).run(p.agentId, p.version, day, isNew ? 1 : 0);
    if (isNew) db.query("UPDATE agents SET downloads_total = downloads_total + 1 WHERE id = ?").run(p.agentId);
    return isNew;
  })();
}

export interface DownloadStats {
  total: number;
  /** Per day, oldest first, for the last `days` days (installs = unique install ids). */
  daily: { day: string; installs: number }[];
  perVersion: { version: string; installs: number }[];
}

/** D12: public counts. */
export function downloadStats(db: Database, agentId: number, days = 30): DownloadStats {
  const from = dayOf(new Date(Date.now() - (days - 1) * 86_400_000));
  const total = (db.query("SELECT COALESCE(SUM(installs), 0) AS n FROM downloads_daily WHERE agent_id = ?").get(agentId) as { n: number }).n;
  const daily = db.query("SELECT day, SUM(installs) AS installs FROM downloads_daily WHERE agent_id = ? AND day >= ? GROUP BY day ORDER BY day").all(agentId, from) as DownloadStats["daily"];
  const perVersion = db.query("SELECT version, SUM(installs) AS installs FROM downloads_daily WHERE agent_id = ? GROUP BY version ORDER BY installs DESC").all(agentId) as DownloadStats["perVersion"];
  return { total, daily, perVersion };
}

/** Delete dedupe rows past retention; returns rows removed. */
export function pruneDownloadSeen(db: Database, now: Date = new Date()): number {
  const cutoff = dayOf(new Date(now.getTime() - SEEN_RETENTION_DAYS * 86_400_000));
  db.query("DELETE FROM pack_download_seen WHERE day < ?").run(cutoff);
  return db.query("DELETE FROM download_seen WHERE day < ?").run(cutoff).changes;
}

/** Record that a logged-in user hired (downloaded with a token) an agent version. */
export function recordHire(db: Database, p: { userId: number; agentId: number; version: string }): void {
  const now = nowIso();
  db.query(
    `INSERT INTO hires (user_id, agent_id, version, first_at, last_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, agent_id) DO UPDATE SET version = excluded.version, last_at = excluded.last_at`,
  ).run(p.userId, p.agentId, p.version, now, now);
}

export interface Hirer {
  userId: number;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  version: string;
  lastAt: string;
}

/** D12: only users with show_hires_public = 1 (and not banned) are named. */
export function listPublicHirers(db: Database, agentId: number, o: { cursor?: string | null; limit?: number } = {}): Page<Hirer> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 2);
  const rows = db.query(
    `SELECT u.id AS userId, u.handle, u.display_name AS displayName, u.avatar_url AS avatarUrl, h.version, h.last_at AS lastAt
     FROM hires h JOIN users u ON u.id = h.user_id
     WHERE h.agent_id = ? AND u.show_hires_public = 1 AND u.banned_at IS NULL
       AND (h.last_at < ? OR (h.last_at = ? AND u.id < ?))
     ORDER BY h.last_at DESC, u.id DESC LIMIT ?`,
  ).all(agentId, c ? String(c[0]) : "￿", c ? String(c[0]) : "￿", c ? Number(c[1]) : Number.MAX_SAFE_INTEGER, limit + 1) as Hirer[];
  return toPage(rows, limit, (h) => [h.lastAt, h.userId]);
}

export function hasHired(db: Database, userId: number, agentId: number): boolean {
  return db.query("SELECT 1 FROM hires WHERE user_id = ? AND agent_id = ?").get(userId, agentId) != null;
}
