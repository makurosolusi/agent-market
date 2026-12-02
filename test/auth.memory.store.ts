import { LastSuperAdminError, type AuthStore, type AuthUser, type TokenRecord } from "../src/auth/auth.store.ts";

/** In-memory AuthStore for tests (also records raw token hashes). */
export function memoryStore() {
  const users = new Map<number, AuthUser>();
  const sessions = new Map<string, { userId: number; expiresAt: number }>();
  const tokens = new Map<number, TokenRecord & { tokenHash: string }>();
  let seq = 0;
  const store: AuthStore = {
    upsertUser(p) {
      const ex = [...users.values()].find((u) => u.githubId === p.githubId);
      const u: AuthUser = { id: ex?.id ?? ++seq, email: null, role: "user", showHiresPublic: false, bannedAt: null, deactivatedAt: null, handleLocked: false, ...ex, ...p };
      users.set(u.id, u);
      return u;
    },
    upsertGoogleUser(p) {
      const email = p.email.toLowerCase();
      const ex = [...users.values()].find((u) => (u as AuthUser & { sub?: string }).sub === p.sub);
      const u = { id: ex?.id ?? ++seq, githubId: null, handle: ex?.handle ?? (email.split("@")[0] ?? "user"), displayName: p.displayName ?? ex?.displayName ?? email,
        avatarUrl: p.avatarUrl ?? ex?.avatarUrl ?? null, email, role: ex?.role ?? "user", showHiresPublic: false, bannedAt: null, deactivatedAt: null, handleLocked: false, ...ex, sub: p.sub } as AuthUser;
      if (p.claimSuperAdmin) u.role = "super_admin";
      users.set(u.id, u);
      return u;
    },
    setHandle(id, handle) {
      const u = users.get(id)!;
      if (u.handleLocked) return "locked";
      if ([...users.values()].some((o) => o.id !== id && o.handle.toLowerCase() === handle.toLowerCase())) return "taken";
      users.set(id, { ...u, handle });
      return "ok";
    },
    getUser: (id) => users.get(id) ?? null,
    updateUser(id, patch) {
      const u = { ...users.get(id)!, ...patch };
      users.set(id, u);
      return u;
    },
    deleteAccount(id) {
      const u = users.get(id);
      const active = (x: AuthUser) => x.role === "super_admin" && !x.bannedAt && !x.deactivatedAt;
      if (u && active(u) && [...users.values()].filter(active).length <= 1) throw new LastSuperAdminError(id);
      users.delete(id);
      for (const [h, s] of sessions) if (s.userId === id) sessions.delete(h);
      for (const [i, t] of tokens) if (t.userId === id) tokens.delete(i);
    },
    createSession: (s) => void sessions.set(s.idHash, { userId: s.userId, expiresAt: s.expiresAt }),
    getSession: (h) => sessions.get(h) ?? null,
    deleteSession: (h) => void sessions.delete(h),
    deleteSessionsForUser(uid) { for (const [h, s] of sessions) if (s.userId === uid) sessions.delete(h); },
    deleteExpiredSessions(now) {
      let n = 0;
      for (const [h, s] of sessions) if (s.expiresAt <= now) { sessions.delete(h); n++; }
      return n;
    },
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
