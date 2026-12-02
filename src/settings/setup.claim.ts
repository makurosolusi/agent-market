/**
 * One-time super-admin claim (plan accounts-roles §2): the wizard's Finish (or the console link printed at start
 * while no super_admin exists) gives one browser a random token in the __Host-setup_claim cookie; only its sha256
 * and expiry are stored. The first Google sign-in presenting it becomes super_admin; upsertGoogleUser deletes the
 * setting in the same transaction, so it works once. A stranger who signs in first only becomes a user.
 */
import type { Database } from "bun:sqlite";
import { timingSafeEqual } from "node:crypto";
import { randomId, sha256Hex } from "../auth/auth.crypto.ts";
import { countActiveSuperAdmins } from "../db/index.ts";
import { effectiveEnv, getSetting, isSetUp, setSettings, SUPER_ADMIN_CLAIM } from "./settings.store.ts";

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

/**
 * At server start: when the market is set up with Google sign-in but has no active super_admin (the claim cookie was
 * lost or expired), issues a fresh claim and returns the link to print in the console; else null.
 */
export function claimLinkAtStart(db: Database, env: Record<string, string | undefined>, now: number): string | null {
  const eff = effectiveEnv(db, env);
  if (!isSetUp(db, env) || !eff.PUBLIC_ORIGIN || !(eff.GOOGLE_CLIENT_ID && eff.GOOGLE_CLIENT_SECRET)) return null;
  if (countActiveSuperAdmins(db) > 0) return null;
  return `${eff.PUBLIC_ORIGIN.replace(/\/+$/, "")}/auth/google/claim?token=${issueClaim(db, now)}`;
}
