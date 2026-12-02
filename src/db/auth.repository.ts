import type { Database } from "bun:sqlite";
import type { AuthStore, AuthUser, Scope, TokenRecord } from "../auth/auth.store.ts";
import { nowIso } from "./db.open.ts";
import { setAgentStatus } from "./agents.repository.ts";
import { LastSuperAdminError } from "../auth/auth.store.ts";
import { countActiveSuperAdmins, setHandle, toUser, upsertGithubUser, upsertGoogleUser, type User } from "./users.repository.ts";

// AuthStore speaks epoch ms; the schema stores ISO text.
const ms = (iso: string | null): number | null => (iso === null ? null : Date.parse(iso));
const iso = (t: number): string => new Date(t).toISOString();

const toAuthUser = (u: User): AuthUser => ({
  id: u.id, githubId: u.githubId, handle: u.handle, displayName: u.displayName ?? u.handle, avatarUrl: u.avatarUrl,
  email: u.email, role: u.role, showHiresPublic: u.showHiresPublic, bannedAt: ms(u.bannedAt), banReason: u.banReason, deactivatedAt: ms(u.deactivatedAt),
  handleLocked: u.handleLockedAt !== null, createdAt: u.createdAt,
});

// rows come straight from SELECT; shape is fixed by the schema
const toToken = (r: any): TokenRecord => ({
  id: r.id, userId: r.user_id, name: r.name, scopes: JSON.parse(r.scopes) as Scope[],
  lastUsedAt: ms(r.last_used_at), createdAt: Date.parse(r.created_at), revokedAt: ms(r.revoked_at),
});

/** bun:sqlite implementation of the auth module's persistence boundary. */
export function sqliteAuthStore(db: Database): AuthStore {
  const getUser = (id: number): AuthUser | null => {
    const r = db.query("SELECT * FROM users WHERE id = ?").get(id) as Parameters<typeof toUser>[0] | null;
    return r ? toAuthUser(toUser(r)) : null;
  };
  const tokenBy = (col: "id" | "token_hash", v: string | number): TokenRecord | null => {
    const r = db.query(`SELECT * FROM api_tokens WHERE ${col} = ?`).get(v);
    return r ? toToken(r) : null;
  };
  return {
    upsertUser: (p) => toAuthUser(upsertGithubUser(db, p)),
    upsertGoogleUser: (p) => toAuthUser(upsertGoogleUser(db, p)),
    setHandle: (id, handle) => setHandle(db, id, handle),
    getUser,
    updateUser(id, patch) {
      if (patch.showHiresPublic !== undefined) db.query("UPDATE users SET show_hires_public = ? WHERE id = ?").run(patch.showHiresPublic ? 1 : 0, id);
      if (patch.displayName !== undefined) db.query("UPDATE users SET display_name = ? WHERE id = ?").run(patch.displayName, id);
      const u = getUser(id);
      if (!u) throw new Error(`updateUser: user ${id} not found`);
      return u;
    },
    /**
     * Plan 5.2 / D12. Reviews and comments keep their text with user_id NULL ("deleted user"); hires, tokens and
     * sessions are removed; the user's agents are unlisted (versions stay downloadable). The users row stays as a
     * tombstone because agents, versions and reports reference it: personal fields are wiped, the GitHub id is
     * freed (negated) and the account is banned so it can never authenticate again.
     * The handle is kept only while the user still owns agents, since it is part of their public ids.
     * Refused (LastSuperAdminError) for the only active super_admin, so the market never loses its owner.
     */
    deleteAccount(id) {
      db.transaction(() => {
        const me = getUser(id);
        if (me?.role === "super_admin" && !me.bannedAt && !me.deactivatedAt && countActiveSuperAdmins(db) <= 1) throw new LastSuperAdminError(id);
        db.query("UPDATE reviews SET user_id = NULL WHERE user_id = ?").run(id);
        db.query("UPDATE comments SET user_id = NULL WHERE user_id = ?").run(id);
        db.query("DELETE FROM hires WHERE user_id = ?").run(id);
        db.query("DELETE FROM api_tokens WHERE user_id = ?").run(id);
        db.query("DELETE FROM sessions WHERE user_id = ?").run(id);
        db.query("DELETE FROM local_passwords WHERE user_id = ?").run(id);
        db.query("DELETE FROM builder_usage WHERE user_id = ?").run(id);
        const owned = db.query("SELECT id FROM agents WHERE author_id = ? AND status <> 'removed'").all(id) as { id: number }[];
        for (const a of owned) setAgentStatus(db, a.id, "unlisted");
        const hasAgents = (db.query("SELECT count(*) AS n FROM agents WHERE author_id = ?").get(id) as { n: number }).n > 0;
        db.query(
          `UPDATE users SET github_id = -id, google_sub = NULL, email = NULL, deactivated_at = NULL, display_name = NULL,
             avatar_url = NULL, show_hires_public = 0, role = 'user', banned_at = ?, handle = CASE WHEN ? THEN handle ELSE 'deleted-' || id END WHERE id = ?`,
        ).run(nowIso(), hasAgents ? 1 : 0, id);
      })();
    },

    createSession: (s) => void db.query("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(s.idHash, s.userId, iso(s.expiresAt), iso(s.createdAt)),
    getSession(idHash) {
      const r = db.query("SELECT user_id, expires_at FROM sessions WHERE id_hash = ?").get(idHash) as { user_id: number; expires_at: string } | null;
      return r ? { userId: r.user_id, expiresAt: Date.parse(r.expires_at) } : null;
    },
    deleteSession: (h) => void db.query("DELETE FROM sessions WHERE id_hash = ?").run(h),
    deleteSessionsForUser: (uid) => void db.query("DELETE FROM sessions WHERE user_id = ?").run(uid),
    deleteExpiredSessions: (now) => db.query("DELETE FROM sessions WHERE expires_at <= ?").run(iso(now)).changes,

    createToken(t) {
      const res = db.query("INSERT INTO api_tokens (user_id, name, token_hash, scopes, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(t.userId, t.name, t.tokenHash, JSON.stringify(t.scopes), iso(t.createdAt));
      return tokenBy("id", Number(res.lastInsertRowid))!;
    },
    findTokenByHash: (h) => tokenBy("token_hash", h),
    touchToken: (id, at) => void db.query("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").run(iso(at), id),
    listTokens: (uid) => db.query("SELECT * FROM api_tokens WHERE user_id = ? ORDER BY id").all(uid).map(toToken),
    revokeToken: (uid, id, at) =>
      db.query("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").run(iso(at), id, uid).changes === 1,
  };
}
