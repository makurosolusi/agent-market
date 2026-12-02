/** Local accounts (the admin and authors, password sign-in, no GitHub needed) and the "first GitHub sign-in becomes admin" fallback. */
import type { Database } from "bun:sqlite";
import type { AuthConfig } from "../auth/auth.config.ts";
import { randomId, sha256Hex } from "../auth/auth.crypto.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { SESSION_COOKIE, setCookie } from "../auth/session.cookie.ts";
import { getPasswordHash, getUserByHandle, getUserById, setRole, upsertGithubUser } from "../db/index.ts";
import { ADMIN_FIRST_GITHUB, deleteSetting, getSetting, LOCAL_ADMIN_PASSWORD_HASH, LOCAL_ADMIN_USER_ID, setSettings } from "./settings.store.ts";

/** GitHub ids are positive, so this id can never collide with a GitHub account. */
const LOCAL_ADMIN_GITHUB_ID = -1;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,38}$/i;
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;

/** Error message for an invalid handle/password pair, or null when valid. */
export function adminInputError(handle: unknown, password: unknown): { field: string; message: string } | null {
  if (typeof handle !== "string" || !HANDLE.test(handle)) return { field: "admin.handle", message: "admin handle: 1-39 letters, digits or dashes" };
  if (typeof password !== "string" || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return { field: "admin.password", message: `admin password: ${PASSWORD_MIN}-${PASSWORD_MAX} characters` };
  }
  return null;
}

/** Creates (or re-points) the local admin user as super_admin; `hash` comes from Bun.password.hash. Call inside the setup transaction. */
export function createLocalAdmin(db: Database, handle: string, hash: string): number {
  const u = upsertGithubUser(db, { githubId: LOCAL_ADMIN_GITHUB_ID, handle, displayName: handle });
  setRole(db, u.id, "super_admin");
  setSettings(db, { [LOCAL_ADMIN_USER_ID]: String(u.id), [LOCAL_ADMIN_PASSWORD_HASH]: hash });
  return u.id;
}

/** The user id of a local account (the admin, or an author an admin created) when handle and password match, else null. */
export async function checkLocalLogin(db: Database, handle: unknown, password: unknown): Promise<number | null> {
  if (typeof handle !== "string" || typeof password !== "string") return null;
  const admin = getUserById(db, Number(getSetting(db, LOCAL_ADMIN_USER_ID)));
  const u = admin && handle.toLowerCase() === admin.handle.toLowerCase() ? admin : getUserByHandle(db, handle);
  const hash = u ? (u === admin ? getSetting(db, LOCAL_ADMIN_PASSWORD_HASH) : getPasswordHash(db, u.id)) : null;
  if (!u || !hash) return null;
  return (await Bun.password.verify(password, hash)) && !u.bannedAt && !u.deactivatedAt ? u.id : null;
}

/** Starts a session and returns its Set-Cookie value. */
export function sessionCookie(store: AuthStore, cfg: AuthConfig, userId: number, now: number): string {
  const sid = randomId();
  store.createSession({ idHash: sha256Hex(sid), userId, expiresAt: now + cfg.sessionTtlMs, createdAt: now });
  return setCookie(SESSION_COOKIE, sid, Math.floor(cfg.sessionTtlMs / 1000));
}

/** Wraps the store so the first GitHub sign-in becomes super_admin when the wizard chose "use GitHub later". */
export function withFirstGithubAdmin(store: AuthStore, db: Database): AuthStore {
  return {
    ...store,
    upsertUser(p) {
      const u = store.upsertUser(p);
      if (getSetting(db, ADMIN_FIRST_GITHUB) !== "1") return u;
      db.transaction(() => {
        setRole(db, u.id, "super_admin");
        deleteSetting(db, ADMIN_FIRST_GITHUB);
      })();
      return store.getUser(u.id)!;
    },
  };
}
