/**
 * One-time super-admin claim (plan accounts-roles §2): wizard step 1 (or the console link printed at start while no
 * super_admin exists, or a link a super_admin creates under Settings) gives one browser a random token in the
 * __Host-setup_claim cookie; only its sha256 and expiry are stored. The first Google sign-in presenting it becomes
 * super_admin; upsertGoogleUser deletes the setting in the same transaction, so it works once. A stranger who signs
 * in first only becomes a user. During setup, that sign-in also finishes setup (withSetupClaim).
 */
import type { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { randomId, sha256Hex } from "../auth/auth.crypto.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { countActiveSuperAdmins } from "../db/index.ts";
import { effectiveEnv, getSetting, isSetUp, setSettings, SETUP_DONE, SUPER_ADMIN_CLAIM } from "./settings.store.ts";

export const CLAIM_TTL_MS = 86_400_000;

/** Stores a fresh claim (replacing any older one) and returns the token for the cookie or link. */
export function issueClaim(db: Database, now: number): string {
  const token = randomId();
  setSettings(db, { [SUPER_ADMIN_CLAIM]: `${sha256Hex(token)}.${now + CLAIM_TTL_MS}` });
  return token;
}

/** True when `token` matches the stored, unexpired claim. */
export function claimValid(db: Database, token: string, now: number): boolean {
  const [hash, exp] = (getSetting(db, SUPER_ADMIN_CLAIM) ?? "").split(".");
  if (!hash || !(Number(exp) > now)) return false;
  return timingSafeEqual(Buffer.from(sha256Hex(token)), Buffer.from(hash.padEnd(64).slice(0, 64)));
}

/** The sign-in link that binds `token` to the browser opening it (GET /auth/google/claim). */
export const claimLink = (origin: string, token: string): string => `${origin.replace(/\/+$/, "")}/auth/google/claim?token=${token}`;

/**
 * Wraps the store so the Google sign-in that consumes the claim while the market is not set up yet marks setup done
 * (same transaction) and calls `onDone` (the server rebuilds its routes: pages stop redirecting to /setup).
 */
export function withSetupClaim(store: AuthStore, db: Database, onDone: () => void): AuthStore {
  return {
    ...store,
    upsertGoogleUser(p) {
      let finished = false;
      const u = db.transaction(() => {
        const user = store.upsertGoogleUser(p);
        if (p.claimSuperAdmin && user.role === "super_admin" && getSetting(db, SETUP_DONE) !== "1") {
          setSettings(db, { [SETUP_DONE]: "1" });
          finished = true;
        }
        return user;
      })();
      if (finished) onDone();
      return u;
    },
  };
}

/**
 * At server start: when the market is set up with Google sign-in but has no active super_admin (the claim cookie was
 * lost or expired), issues a fresh claim and returns the link to print in the console; else null.
 */
export function claimLinkAtStart(db: Database, env: Record<string, string | undefined>, now: number): string | null {
  const eff = effectiveEnv(db, env);
  if (!isSetUp(db, env) || !eff.PUBLIC_ORIGIN || !(eff.GOOGLE_CLIENT_ID && eff.GOOGLE_CLIENT_SECRET)) return null;
  if (countActiveSuperAdmins(db) > 0) return null;
  return claimLink(eff.PUBLIC_ORIGIN, issueClaim(db, now));
}
