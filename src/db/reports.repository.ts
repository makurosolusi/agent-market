import type { Database } from "bun:sqlite";
import { setAgentStatus } from "./agents.repository.ts";
import { nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";
import { logModeration } from "./moderation.repository.ts";
import { enqueueReview } from "./queue.repository.ts";

/** 3 open reports from distinct accounts on a listed agent/version auto-unlist it pending review. */
export const AUTO_UNLIST_REPORTS = 3;
export const REPORT_REASONS = ["malicious", "prompt-injection", "impersonation", "license", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type TargetKind = "agent" | "version" | "review" | "comment" | "user";

export interface Report {
  id: number;
  targetKind: TargetKind;
  targetId: number;
  reporterId: number;
  reason: ReportReason;
  note: string;
  status: "open" | "actioned" | "dismissed";
  createdAt: string;
}

/** File a report (one per reporter per target; repeat is a no-op). Returns whether it triggered an auto-unlist. */
export function createReport(db: Database, p: { targetKind: TargetKind; targetId: number; reporterId: number; reason: ReportReason; note?: string }): { id: number | null; autoUnlisted: boolean } {
  if (!REPORT_REASONS.includes(p.reason)) throw new RangeError(`unknown report reason: ${p.reason}`);
  return db.transaction(() => {
    const res = db.query("INSERT OR IGNORE INTO reports (target_kind, target_id, reporter_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(p.targetKind, p.targetId, p.reporterId, p.reason, p.note ?? "", nowIso());
    if (res.changes === 0) return { id: null, autoUnlisted: false };
    const agentId = p.targetKind === "agent" ? p.targetId : p.targetKind === "version" ? (db.query("SELECT agent_id FROM agent_versions WHERE id = ?").get(p.targetId) as { agent_id: number } | null)?.agent_id : undefined;
    let autoUnlisted = false;
    if (agentId != null) {
      const n = (db.query("SELECT count(DISTINCT reporter_id) AS n FROM reports WHERE target_kind = ? AND target_id = ? AND status = 'open'").get(p.targetKind, p.targetId) as { n: number }).n;
      const st = (db.query("SELECT status FROM agents WHERE id = ?").get(agentId) as { status: string } | null)?.status;
      if (n >= AUTO_UNLIST_REPORTS && st === "listed") {
        setAgentStatus(db, agentId, "unlisted");
        enqueueReview(db, agentId, null, `reports:${p.targetKind}:${p.targetId}`);
        logModeration(db, { actorId: null, action: "auto-unlist", targetKind: p.targetKind, targetId: p.targetId, reason: `${n} open reports` });
        autoUnlisted = true;
      }
    }
    return { id: Number(res.lastInsertRowid), autoUnlisted };
  })();
}

export function listOpenReports(db: Database, o: { cursor?: string | null; limit?: number } = {}): Page<Report> {
  const limit = clampLimit(o.limit);
  const c = decodeCursor(o.cursor, 1);
  const rows = db.query(
    `SELECT id, target_kind AS targetKind, target_id AS targetId, reporter_id AS reporterId, reason, note, status, created_at AS createdAt
     FROM reports WHERE status = 'open' AND id > ? ORDER BY id ASC LIMIT ?`,
  ).all(c ? Number(c[0]) : 0, limit + 1) as Report[];
  return toPage(rows, limit, (r) => [r.id]);
}

/** Moderator closes a report as actioned or dismissed; logged. */
export function resolveReport(db: Database, reportId: number, actorId: number, outcome: "actioned" | "dismissed"): void {
  db.transaction(() => {
    const res = db.query("UPDATE reports SET status = ?, handled_by = ? WHERE id = ? AND status = 'open'").run(outcome, actorId, reportId);
    if (res.changes === 0) throw new Error(`resolveReport: open report ${reportId} not found`);
    logModeration(db, { actorId, action: `report-${outcome}`, targetKind: "report", targetId: reportId });
  })();
}
