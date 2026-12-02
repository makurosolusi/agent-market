import { Database } from "bun:sqlite";
import { MIGRATIONS } from "./db.schema.ts";

export const nowIso = (): string => new Date().toISOString();
export const dayOf = (d: Date = new Date()): string => d.toISOString().slice(0, 10);

/** Open (or create) the market database, apply pragmas and pending migrations. */
export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL"); // no-op for :memory:
  db.run("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

/** Apply MIGRATIONS entries beyond PRAGMA user_version; each runs in one transaction. */
export function migrate(db: Database): void {
  const current = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.run(MIGRATIONS[v]!);
      db.run(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}

/** Bump and return the global change counter that backs /v1/index etags. */
export function nextSeq(db: Database): number {
  return (db.query("UPDATE meta SET value = value + 1 WHERE key = 'seq' RETURNING value").get() as { value: number }).value;
}

export function currentSeq(db: Database): number {
  return (db.query("SELECT value FROM meta WHERE key = 'seq'").get() as { value: number }).value;
}
