/**
 * /dev › System and Logs (super_admin only, plan accounts-roles §6):
 *   GET  /v1/dev/system                    version, Bun, uptime, DB size, migrations, backups, signing keys, settings source per key
 *   POST /v1/dev/system/backup             VACUUM INTO <db dir>/backups/market-<time>.db
 *   POST /v1/dev/system/prune-sessions     drops expired sessions now
 *   GET  /v1/dev/logs?after=&level=&kind=&q=   the in-memory log ring (already redacted)
 */
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { MIGRATIONS } from "../db/db.schema.ts";
import { logModeration } from "../db/index.ts";
import { fail } from "../publish/publish.http.ts";
import { EDITABLE_KEYS, getSetting } from "../settings/settings.store.ts";
import type { Signer } from "../signing/key.store.ts";
import { requireStaff, type StaffDeps } from "../admin/admin.guard.ts";
import { readLogs } from "./logs.buffer.ts";

export interface SystemDeps extends StaffDeps {
  signer: Signer;
  env: Record<string, string | undefined>;
}

const STARTED = Date.now();
const backupDir = (file: string) => join(dirname(file), "backups");

/** Backups written by POST /backup: how many and the newest (name, size); null for an in-memory database. */
function backups(file: string) {
  if (!file || file === ":memory:") return null;
  const dir = backupDir(file);
  const names = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".db")).sort() : [];
  const latest = names.at(-1);
  return { count: names.length, latest: latest ? { file: latest, bytes: statSync(join(dir, latest)).size } : null };
}

function systemInfo(d: SystemDeps) {
  const n = (sql: string) => Object.values(d.db.query(sql).get() as Record<string, number>)[0]!;
  return {
    version: pkg.version,
    bun: Bun.version,
    uptimeSeconds: Math.floor((Date.now() - STARTED) / 1000),
    dbSizeBytes: n("PRAGMA page_count") * n("PRAGMA page_size"),
    migrations: { applied: n("PRAGMA user_version"), latest: MIGRATIONS.length },
    backups: backups(d.db.filename),
    signingKeys: d.signer.chain.map((k) => ({ keyId: k.keyId, validFrom: k.validFrom, active: k === d.signer.chain.at(-1) })),
    // key names and where each comes from; never values
    settings: EDITABLE_KEYS.map((key) => ({ key, source: d.env[key] ? "env" : getSetting(d.db, key) !== null ? "db" : "unset" })),
  };
}

export async function handleDevSystem(req: Request, d: SystemDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  if (path !== "/v1/dev/logs" && path !== "/v1/dev/system" && !path.startsWith("/v1/dev/system/")) return null;
  const p = requireStaff(req, d, "super_admin");
  if (p instanceof Response) return p;
  const get = req.method === "GET";

  if (path === "/v1/dev/logs") {
    if (!get) return fail(405, "method_not_allowed", "Method not allowed");
    const sp = url.searchParams;
    return Response.json({ items: readLogs({ after: Number(sp.get("after") ?? 0) || 0, level: sp.get("level") || undefined, kind: sp.get("kind") || undefined, q: sp.get("q") || undefined }) });
  }
  if (path === "/v1/dev/system") return get ? Response.json(systemInfo(d)) : fail(405, "method_not_allowed", "Method not allowed");
  if (get) return fail(405, "method_not_allowed", "Method not allowed");

  if (path === "/v1/dev/system/backup") {
    const file = d.db.filename;
    if (!file || file === ":memory:") return fail(409, "no_file", "This database lives in memory; nothing to back up");
    const dir = backupDir(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const out = join(dir, `market-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
    d.db.query("VACUUM INTO ?").run(out);
    logModeration(d.db, { actorId: p.user.id, action: "system.backup", targetKind: "system", targetId: 0 });
    return Response.json({ file: out.slice(dirname(file).length + 1) }, { status: 201 });
  }
  if (path === "/v1/dev/system/prune-sessions") {
    const removed = d.store.deleteExpiredSessions(d.now());
    logModeration(d.db, { actorId: p.user.id, action: "system.prune_sessions", targetKind: "system", targetId: 0, reason: String(removed) });
    return Response.json({ removed });
  }
  return fail(404, "not_found", "Unknown route");
}
