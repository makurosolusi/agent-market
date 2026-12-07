/** Shared HTTP bits for the publish and admin handlers. */
import type { Database } from "bun:sqlite";
import type { AuthConfig } from "../auth/auth.config.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import type { WriteLimits } from "../auth/write.limit.ts";
import type { Signer } from "../signing/key.store.ts";
import type { PublishError } from "./publish.service.ts";

export interface PublishDeps {
  db: Database;
  signer: Signer;
  cfg: AuthConfig;
  store: AuthStore;
  now: () => number;
  /** Per-user write caps; omitted = unlimited (unit tests). */
  limits?: WriteLimits;
}

/** JSON body cap: agent.md (256 KiB) plus metadata. */
export const MAX_BODY_BYTES = 300 * 1024;
/** Cap of the publish routes (lint and new version): agent.md plus a bundle of up to 1 MiB, JSON-escaped. */
export const MAX_PUBLISH_BODY_BYTES = 2 * 1024 * 1024;

export const fail = (status: number, code: string, message: string, extra: Partial<PublishError> = {}): Response =>
  Response.json({ error: { code, message, ...extra } }, { status });

export const failFrom = (e: PublishError): Response => {
  const { status, code, message, ...extra } = e;
  return fail(status, code, message, extra);
};

/** Reads a JSON object body of at most `max` bytes; returns a 413/400 Response when too large or not an object. */
export async function readBody(req: Request, max = MAX_BODY_BYTES): Promise<Record<string, unknown> | Response> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > max) return fail(413, "too_large", `body is over ${max} bytes`);
  const text = await req.text();
  if (Buffer.byteLength(text) > max) return fail(413, "too_large", `body is over ${max} bytes`);
  let b: unknown;
  try { b = JSON.parse(text); } catch { return fail(400, "bad_body", "JSON object expected"); }
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : fail(400, "bad_body", "JSON object expected");
}
