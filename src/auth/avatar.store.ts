/**
 * Google profile pictures, proxied and cached (plan accounts-roles §2): fetched server-side at sign-in into
 * <data>/avatars/<sha256 of the picture URL>, served at /assets/avatars/<sha256>. Visitors never hit Google and
 * CSP keeps img-src 'self'. Naming by URL hash means a picture is refetched only when its URL changes.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "./auth.crypto.ts";
import { errorResponse } from "./auth.guard.ts";
import type { Fetch } from "./github.oauth.ts";

export const AVATAR_MAX_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const FILE = /^\/assets\/avatars\/([0-9a-f]{64})$/;
const GOOGLE_HOST = /(^|\.)googleusercontent\.com$/;

/** Sniffed from magic bytes; anything else is refused, so we never serve a type the browser could run. */
function imageType(b: Uint8Array): string | null {
  const at = (sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
  if (at([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Reads at most `max` bytes; throws when the body is larger. */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const c of res.body ?? []) {
    n += c.byteLength;
    if (n > max) throw new Error(`over ${max} bytes`);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/**
 * Downloads a Google picture into `dir` and returns its served path, or null when there is no picture or it was
 * refused (not a Google host, not an image, too large, slow). Failures are logged and never block sign-in.
 */
export async function storeGoogleAvatar(picture: string | null, dir: string, f: Fetch): Promise<string | null> {
  if (!picture) return null;
  let url: URL;
  try {
    url = new URL(picture);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !GOOGLE_HOST.test(url.hostname)) return null;
  const sha = sha256Hex(url.href);
  const served = `/assets/avatars/${sha}`;
  if (await Bun.file(join(dir, sha)).exists()) return served;
  try {
    const res = await f(url.href, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
    if (!res.ok) throw new Error(`status ${res.status}`);
    if (!(res.headers.get("content-type") ?? "").startsWith("image/")) throw new Error("not image/*");
    if (Number(res.headers.get("content-length") ?? 0) > AVATAR_MAX_BYTES) throw new Error(`over ${AVATAR_MAX_BYTES} bytes`);
    const bytes = await readCapped(res, AVATAR_MAX_BYTES);
    if (!imageType(bytes)) throw new Error("unknown image format");
    mkdirSync(dir, { recursive: true });
    await Bun.write(join(dir, sha), bytes);
    return served;
  } catch (e) {
    console.warn(`auth: avatar ${sha.slice(0, 12)} not stored: ${(e as Error).message}`);
    return null;
  }
}

/** GET /assets/avatars/<sha256>; null for other paths. */
export async function handleAvatar(req: Request, dir: string): Promise<Response | null> {
  const m = FILE.exec(new URL(req.url).pathname);
  if (!m || (req.method !== "GET" && req.method !== "HEAD")) return null;
  const f = Bun.file(join(dir, m[1]!));
  if (!(await f.exists())) return errorResponse(404, "not_found", "Avatar not found");
  const bytes = new Uint8Array(await f.arrayBuffer());
  return new Response(req.method === "HEAD" ? null : bytes, {
    headers: {
      "content-type": imageType(bytes) ?? "application/octet-stream", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'", "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
