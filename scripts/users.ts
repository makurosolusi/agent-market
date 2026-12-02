/**
 * Break-glass account recovery from the server shell (shell access is the trust root; plan accounts-roles §2).
 * Usage: bun scripts/users.ts promote <email|handle> <user|admin|super_admin>
 *        bun scripts/users.ts unban <email|handle>
 * Uses MARKET_DB_PATH (default <DATA_DIR or data>/market.db). The user's sessions are revoked so the change applies at next sign-in.
 */
import { ROLES, type Role } from "../src/auth/roles.ts";
import { getUserByHandle, getUserById, openDb, setBanned, setRole, sqliteAuthStore } from "../src/db/index.ts";

const DEFAULT_DB_PATH = `${Bun.env.DATA_DIR || "data"}/market.db`; // same default as src/server.ts
const USAGE = "usage: bun scripts/users.ts promote <email|handle> <user|admin|super_admin> | unban <email|handle>";

const [cmd, who, role] = Bun.argv.slice(2);
if (!who || (cmd !== "promote" && cmd !== "unban") || (cmd === "promote" && !ROLES.includes(role as Role))) {
  console.error(USAGE);
  process.exit(2);
}
const db = openDb(Bun.env.MARKET_DB_PATH || DEFAULT_DB_PATH);
const byEmail = db.query("SELECT id FROM users WHERE email = ?").get(who.toLowerCase()) as { id: number } | null;
const user = byEmail ? getUserById(db, byEmail.id) : getUserByHandle(db, who);
if (!user) {
  console.error("users: no account with that email or handle");
  process.exit(1);
}
if (cmd === "promote") setRole(db, user.id, role as Role);
else setBanned(db, user.id, false);
sqliteAuthStore(db).deleteSessionsForUser(user.id);
console.log(`users: ${cmd === "promote" ? `${user.handle} is now ${role}` : `${user.handle} is unbanned`}; sessions revoked`);
