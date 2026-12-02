import type { AuthStore, Scope, TokenRecord } from "./auth.store.ts";
import { randomId, sha256Hex } from "./auth.crypto.ts";

export const TOKEN_PREFIX = "amk_";
export const MAX_TOKENS_PER_USER = 20;
const VALID_SCOPES: Scope[] = ["publish", "read-private"];

export const parseScopes = (v: unknown): Scope[] | null =>
  Array.isArray(v) && v.length > 0 && v.every((s) => VALID_SCOPES.includes(s)) ? [...new Set(v)] as Scope[] : null;

/** Creates a token; the plaintext is returned once and only its sha256 is stored. */
export function issueToken(
  store: AuthStore, userId: number, name: string, scopes: Scope[], now: number,
): { token: string; record: TokenRecord } {
  const token = TOKEN_PREFIX + randomId();
  const record = store.createToken({ userId, name, tokenHash: sha256Hex(token), scopes, createdAt: now });
  return { token, record };
}

/** Resolves a Bearer token to its live record, or null (unknown, revoked). */
export function verifyToken(store: AuthStore, bearer: string, now: number): TokenRecord | null {
  if (!bearer.startsWith(TOKEN_PREFIX)) return null;
  const rec = store.findTokenByHash(sha256Hex(bearer));
  if (!rec || rec.revokedAt !== null) return null;
  store.touchToken(rec.id, now);
  return rec;
}
