import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { canOpen, homeFor, isAdmin, isSuperAdmin } from "../src/auth/roles.ts";
import { migrate } from "../src/db/index.ts";
import { MIGRATIONS } from "../src/db/db.schema.ts";

/** A database as shipped before the roles migration: entries 1-4 applied. */
function oldDb(): Database {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  for (const m of MIGRATIONS.slice(0, 4)) db.run(m as string);
  db.run("PRAGMA user_version = 4");
  const u = db.query("INSERT INTO users (id, github_id, handle, role, created_at) VALUES (?, ?, ?, ?, 'x')");
  u.run(1, 11, "root", "admin");
  u.run(2, 12, "mod", "moderator");
  u.run(3, 13, "pat", "user");
  db.run("INSERT INTO agents (id, author_id, slug, title, summary, category, license, created_at, updated_at) VALUES (1, 3, 's', 't', 's', 'c', 'MIT', 'x', 'x')");
  db.run("INSERT INTO agent_versions (agent_id, version, body, sha256, size, tools, signature, key_id, created_at) VALUES (1, '1.0.0', 'b', 'h', 1, '[]', 's', 'k', '2026-01-01T00:00:00Z')");
  db.run("INSERT INTO api_tokens (user_id, name, token_hash, created_at) VALUES (2, 't', 'h1', 'x')");
  db.run("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES ('s1', 1, 'x', 'x')");
  db.run("INSERT INTO local_passwords (user_id, hash) VALUES (1, 'h')");
  return db;
}

test("migration renames roles (admin -> super_admin, moderator -> admin), keeps children, passes foreign_key_check", () => {
  const db = oldDb();
  migrate(db);
  const roles = db.query("SELECT handle, role FROM users ORDER BY id").all();
  expect(roles).toEqual([{ handle: "root", role: "super_admin" }, { handle: "mod", role: "admin" }, { handle: "pat", role: "user" }]);
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect((db.query("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys).toBe(1);
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
  for (const t of ["api_tokens", "sessions", "agents", "local_passwords"]) expect((db.query(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n).toBe(1);
  // a handle of someone who already published is frozen; others are not
  expect(db.query("SELECT handle_locked_at AS l FROM users WHERE id = 3").get()).toEqual({ l: "2026-01-01T00:00:00Z" });
  expect(db.query("SELECT handle_locked_at AS l FROM users WHERE id = 1").get()).toEqual({ l: null });
  expect(() => db.run("UPDATE users SET role = 'moderator' WHERE id = 1")).toThrow();
  expect((db.query("SELECT count(*) AS n FROM categories").get() as { n: number }).n).toBe(6);
});

test("migrate() twice leaves roles alone (the rename must not chain)", () => {
  const db = oldDb();
  migrate(db);
  migrate(db);
  expect(db.query("SELECT role FROM users ORDER BY id").all()).toEqual([{ role: "super_admin" }, { role: "admin" }, { role: "user" }]);
});

test("a migration that leaves a dangling foreign key is rolled back", () => {
  const db = oldDb();
  db.run("PRAGMA foreign_keys = OFF");
  db.run("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES ('orphan', 99, 'x', 'x')");
  db.run("PRAGMA foreign_keys = ON");
  expect(() => migrate(db)).toThrow(/foreign_key_check/);
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(4);
  expect(db.query("SELECT role FROM users WHERE id = 1").get()).toEqual({ role: "admin" });
  expect((db.query("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys).toBe(1);
});

test("role helpers and canOpen table", () => {
  const [user, admin, root] = (["user", "admin", "super_admin"] as const).map((role) => ({ role }));
  expect([isAdmin(user), isAdmin(admin), isAdmin(root), isAdmin(null)]).toEqual([false, true, true, false]);
  expect([isSuperAdmin(admin), isSuperAdmin(root)]).toEqual([false, true]);
  const row = (path: string) => [null, user, admin, root].map((u) => canOpen(u, path));
  expect(row("/")).toEqual([true, true, true, true]);
  expect(row("/market/acme/x")).toEqual([true, true, true, true]);
  expect(row("/build")).toEqual([false, true, true, true]);
  expect(row("/profile/bots")).toEqual([false, true, true, true]);
  expect(row("/admin/settings")).toEqual([false, false, true, true]);
  expect(row("/dev")).toEqual([false, false, false, true]);
  expect(row("/administrator")).toEqual([true, true, true, true]); // prefix match is per path segment
  expect([homeFor(user), homeFor(admin), homeFor(root)]).toEqual(["/market", "/admin", "/admin"]);
});
