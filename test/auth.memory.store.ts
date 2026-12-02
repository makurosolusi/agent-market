import type { AuthStore, AuthUser, TokenRecord } from "../src/auth/auth.store.ts";

/** In-memory AuthStore for tests (also records raw token hashes). */
export function memoryStore() {
  const users = new Map<number, AuthUser>();
  const sessions = new Map<string, { userId: number; expiresAt: number }>();
  const tokens = new Map<number, TokenRecord & { tokenHash: string }>();
  let seq = 0;
  const store: AuthStore = {
    upsertUser(p) {
      const ex = [...users.values()].find((u) => u.githubId === p.githubId);
      const u: AuthUser = { id: ex?.id ?? ++seq, role: "user", showHiresPublic: false, bannedAt: null, ...ex, ...p };
      users.set(u.id, u);
      return u;
    },
    getUser: (id) => users.get(id) ?? null,
    updateUser(id, patch) {
      const u = { ...users.get(id)!, ...patch };
      users.set(id, u);
      return u;
    },
    deleteAccount(id) {
      users.delete(id);
      for (const [h, s] of sessions) if (s.userId === id) sessions.delete(h);
      for (const [i, t] of tokens) if (t.userId === id) tokens.delete(i);
    },
    createSession: (s) => void sessions.set(s.idHash, { userId: s.userId, expiresAt: s.expiresAt }),
    getSession: (h) => sessions.get(h) ?? null,
    deleteSession: (h) => void sessions.delete(h),
    createToken(t) {
      const r = { id: ++seq, userId: t.userId, name: t.name, scopes: t.scopes, lastUsedAt: null, createdAt: t.createdAt, revokedAt: null, tokenHash: t.tokenHash };
      tokens.set(r.id, r);
      return r;
    },
    findTokenByHash: (h) => [...tokens.values()].find((t) => t.tokenHash === h) ?? null,
    touchToken(id, at) { tokens.get(id)!.lastUsedAt = at; },
    listTokens: (uid) => [...tokens.values()].filter((t) => t.userId === uid),
    revokeToken(uid, id, at) {
      const t = tokens.get(id);
      if (!t || t.userId !== uid) return false;
      t.revokedAt = at;
      return true;
    },
  };
  return { store, users, sessions, tokens };
}
