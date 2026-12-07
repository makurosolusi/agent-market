import type { Database } from "bun:sqlite";
import type { BundleFile } from "../contract/contract.types.ts";
import { VISIBLE_VERSION } from "./versions.repository.ts";

/** A bundle file as stored: the manifest entry plus its UTF-8 text. */
export interface StoredFile extends BundleFile { body: string }

// Docs and data are not code; everything else (scripts, html, svg) can run or load code on the user's machine.
const DATA_EXTENSIONS = [".md", ".txt", ".json", ".yaml", ".yml", ".css"];
/** True when the file may execute or load code: anything under scripts/ or marked executable (mode 0755) whatever its extension, else by extension (LICENSE and SKILL.md are data). */
export const isCodePath = (path: string, mode = "0644"): boolean => {
  if (path.startsWith("scripts/") || mode === "0755") return true;
  const dot = path.lastIndexOf(".");
  return dot > 0 && !DATA_EXTENSIONS.includes(path.slice(dot).toLowerCase());
};

// rows come straight from SELECT; shape is fixed by the schema
const toEntry = (r: any): BundleFile => ({ path: r.path, size: r.size, sha256: r.sha256, mode: r.mode });

/** Manifest entries of one version, ordered by path (code-unit order, as the signature sorts them). */
export function getVersionFiles(db: Database, versionId: number): BundleFile[] {
  return db.query("SELECT path, size, sha256, mode FROM agent_version_files WHERE version_id = ? ORDER BY path").all(versionId).map(toEntry);
}

/** One stored file, or null. `path` is matched as a plain string, never resolved against a filesystem. */
export function getVersionFile(db: Database, versionId: number, path: string): StoredFile | null {
  const r = db.query("SELECT path, size, sha256, mode, body FROM agent_version_files WHERE version_id = ? AND path = ?").get(versionId, path) as any;
  return r ? { ...toEntry(r), body: r.body } : null;
}

/** Entries of many versions in one query, keyed by version id (versions without files are absent). */
export function getFilesByVersion(db: Database, versionIds: number[]): Map<number, BundleFile[]> {
  const out = new Map<number, BundleFile[]>();
  if (!versionIds.length) return out;
  const rows = db.query(`SELECT version_id, path, size, sha256, mode FROM agent_version_files WHERE version_id IN (${versionIds.map(() => "?").join(",")}) ORDER BY version_id, path`).all(...versionIds) as any[];
  for (const r of rows) (out.get(r.version_id) ?? out.set(r.version_id, []).get(r.version_id)!).push(toEntry(r));
  return out;
}

/** Ids of the given agents whose latest version carries a code file (one query, for list cards). */
export function agentsWithCode(db: Database, agentIds: number[]): Set<number> {
  if (!agentIds.length) return new Set();
  const rows = db.query(
    `SELECT a.id, f.path, f.mode FROM agents a JOIN agent_versions v ON v.agent_id = a.id AND v.version = a.latest_version
     JOIN agent_version_files f ON f.version_id = v.id WHERE a.id IN (${agentIds.map(() => "?").join(",")})`,
  ).all(...agentIds) as { id: number; path: string; mode: string }[];
  return new Set(rows.filter((r) => isCodePath(r.path, r.mode)).map((r) => r.id));
}

/** Files of the newest version of an agent that is visible (not queued or rejected): the baseline for "did the code change". */
export function previousVisibleFiles(db: Database, agentId: number): BundleFile[] | null {
  const v = db.query(`SELECT v.id FROM agent_versions v WHERE v.agent_id = ? AND ${VISIBLE_VERSION} ORDER BY v.id DESC LIMIT 1`).get(agentId) as { id: number } | null;
  return v ? getVersionFiles(db, v.id) : null;
}
