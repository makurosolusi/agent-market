import { Database } from "bun:sqlite";
import { MIGRATIONS } from "./db.schema.ts";

export const nowIso = (): string => new Date().toISOString();
export const dayOf = (d: Date = new Date()): string => d.toISOString().slice(0, 10);

/** A parent-table rebuild is the riskiest migration: copy a file DB with existing data aside first (VACUUM INTO). */
function backupBeforeRebuild(db: Database, path: string): void {
  if (path === ":memory:") return;
  const current = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (current === 0 || !MIGRATIONS.slice(current).some((m) => typeof m !== "string")) return;
  db.query("VACUUM INTO ?").run(`${path}.pre-v${current}.${Date.now()}.bak`);
}

/** Open (or create) the market database, apply pragmas and pending migrations. */
export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL"); // no-op for :memory:
  db.run("PRAGMA foreign_keys = ON");
  backupBeforeRebuild(db, path);
  migrate(db);
  return db;
}

/** Apply MIGRATIONS entries beyond PRAGMA user_version; each runs in one transaction. */
export function migrate(db: Database): void {
  const current = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    const m = MIGRATIONS[v]!;
    const sql = typeof m === "string" ? m : m.sql;
    const run = db.transaction(() => {
      db.run(sql);
      if (typeof m !== "string") {
        // a parent-table rebuild must leave no dangling reference; throwing here rolls the whole entry back
        const bad = db.query("PRAGMA foreign_key_check").all();
        if (bad.length) throw new Error(`migration ${v + 1}: foreign_key_check found ${bad.length} violation(s)`);
      }
      db.run(`PRAGMA user_version = ${v + 1}`);
    });
    if (typeof m === "string") run();
    else {
      // PRAGMA foreign_keys is a no-op inside a transaction, so it is flipped around it
      db.run("PRAGMA foreign_keys = OFF");
      try {
        run();
      } finally {
        db.run("PRAGMA foreign_keys = ON");
      }
    }
  }
}

/** Bump and return the global change counter that backs /v1/index etags. */
export function nextSeq(db: Database): number {
  return (db.query("UPDATE meta SET value = value + 1 WHERE key = 'seq' RETURNING value").get() as { value: number }).value;
}

export function currentSeq(db: Database): number {
  return (db.query("SELECT value FROM meta WHERE key = 'seq'").get() as { value: number }).value;
}
