import { expect, test } from "bun:test";
import { openDb } from "../src/db/index.ts";
import { MIGRATIONS } from "../src/db/db.schema.ts";
import { freshDb } from "./db.fixture.ts";

test("migrations are idempotent and record user_version", () => {
  const db = freshDb();
  db.run(MIGRATIONS[0] as string); // re-running a shipped entry must not fail
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
});

test("the pack migration can be applied twice and keeps its tables", () => {
  const db = freshDb();
  db.run(MIGRATIONS[MIGRATIONS.length - 1] as string);
  for (const t of ["packs", "pack_versions", "pack_members", "pack_download_seen"]) expect(db.query("SELECT 1 FROM sqlite_master WHERE name = ?").get(t)).not.toBeNull();
});

test("reopening a file database keeps data and does not re-migrate", async () => {
  const path = `${Bun.env.TMPDIR ?? "/tmp"}/market-${crypto.randomUUID()}.db`;
  const a = openDb(path);
  a.run("INSERT INTO meta (key, value) VALUES ('probe', 7)");
  a.close();
  const b = openDb(path);
  expect((b.query("SELECT value FROM meta WHERE key='probe'").get() as { value: number }).value).toBe(7);
  b.close();
  for (const s of ["", "-wal", "-shm"]) await Bun.file(path + s).delete().catch(() => {});
});

test("no table has a column that could hold an IP address", () => {
  const db = freshDb();
  const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'agents_fts%'").all() as { name: string }[];
  expect(tables.length).toBeGreaterThan(10);
  for (const { name } of tables) {
    const cols = (db.query(`SELECT name FROM pragma_table_info('${name}')`).all() as { name: string }[]).map((c) => c.name);
    for (const c of cols) expect(c).not.toMatch(/(^|_)(ip|ipv4|ipv6|remote_addr|client_addr|address)(_|$)/i);
  }
});

test("show_hires_public defaults to 0 and type is worker-only", () => {
  const db = freshDb();
  db.run("INSERT INTO users (github_id, handle, created_at) VALUES (1, 'a', 'x')");
  expect((db.query("SELECT show_hires_public AS s FROM users").get() as { s: number }).s).toBe(0);
  expect(() => db.run("INSERT INTO agents (author_id, slug, type, title, summary, category, license, created_at, updated_at) VALUES (1,'s','job','t','s','c','MIT','x','x')")).toThrow();
});
