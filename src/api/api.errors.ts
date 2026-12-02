import type { ErrorResponse } from "../contract/contract.types.ts";

/** Error body shared with the auth module: `{ error: { code, message, field? } }`. */
export function apiError(status: number, code: string, message: string, field?: string, headers?: HeadersInit): Response {
  const body: ErrorResponse = { error: { code, message, ...(field ? { field } : {}) } };
  return Response.json(body, { status, headers });
}

export const notFound = (message: string): Response => apiError(404, "not_found", message);
export const badParam = (field: string, message: string): Response => apiError(400, "bad_param", message, field);

/** Cache policies: the file and manifest never change; lists and the index must stay fresh. */
export const CACHE = {
  immutable: "public, max-age=31536000, immutable",
  manifest: "public, max-age=3600",
  list: "public, max-age=60",
  wellKnown: "public, max-age=300",
} as const;

/** Sends `body` with a content-hash ETag, or 304 when the client's If-None-Match matches. Works for every read endpoint. */
export function withEtag(req: Request, body: string | Uint8Array<ArrayBuffer>, contentType: string, cache: string, extra: HeadersInit = {}): Response {
  const etag = `"${new Bun.CryptoHasher("sha256").update(body).digest("hex").slice(0, 32)}"`;
  const headers = new Headers(extra);
  headers.set("ETag", etag);
  headers.set("Cache-Control", cache);
  const inm = req.headers.get("if-none-match");
  if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) return new Response(null, { status: 304, headers });
  headers.set("Content-Type", contentType);
  return new Response(req.method === "HEAD" ? null : body, { headers });
}

export const jsonEtag = (req: Request, value: unknown, cache: string): Response =>
  withEtag(req, JSON.stringify(value), "application/json", cache);
