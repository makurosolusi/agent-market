import { LIST_LIMIT_DEFAULT, LIST_LIMIT_MAX } from "../contract/contract.types.ts";

export type CursorPart = string | number;
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Thrown for a malformed cursor; the API layer maps it to 400. */
export class CursorError extends Error {}

/** Clamp a client limit to 1..LIST_LIMIT_MAX (default LIST_LIMIT_DEFAULT). */
export function clampLimit(limit?: number | null): number {
  if (limit == null || !Number.isFinite(limit)) return LIST_LIMIT_DEFAULT;
  return Math.min(LIST_LIMIT_MAX, Math.max(1, Math.floor(limit)));
}

export function encodeCursor(parts: CursorPart[]): string {
  return Buffer.from(JSON.stringify(parts)).toString("base64url");
}

/** Decode an opaque cursor into `arity` parts, or null when absent. */
export function decodeCursor(cursor: string | null | undefined, arity: number): CursorPart[] | null {
  if (!cursor) return null;
  try {
    const parts = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Array.isArray(parts) && parts.length === arity && parts.every((p) => typeof p === "string" || typeof p === "number")) {
      return parts as CursorPart[];
    }
  } catch {
    // fall through to the CursorError below
  }
  throw new CursorError("invalid cursor");
}

/** Build a page from rows fetched with `limit + 1`. */
export function toPage<T>(rows: T[], limit: number, cursorOf: (row: T) => CursorPart[]): Page<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(cursorOf(last)) : null };
}
