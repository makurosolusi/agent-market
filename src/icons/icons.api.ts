/** Icon routes: POST /v1/icons (PNG upload, session or `publish` token) and GET /assets/icons/<sha256>.png. Null for other paths. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, errorResponse, requireAuth } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { sha256Hex } from "../contract/contract.signature.ts";
import { ICON_MAX_BYTES, PngError, sanitizePng } from "./icon.png.sanitize.ts";

export interface IconDeps { cfg: AuthConfig; store: AuthStore; dir: string; now: () => number }

const FILE = /^\/assets\/icons\/([0-9a-f]{64})\.png$/;
const SERVE_HEADERS = {
  "content-type": "image/png", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'",
  "cross-origin-resource-policy": "cross-origin", "cache-control": "public, max-age=31536000, immutable",
};
const MULTIPART_OVERHEAD = 4096;

async function uploaded(req: Request): Promise<Uint8Array | null> {
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const f = (await req.formData()).get("file");
    return f instanceof Blob ? new Uint8Array(await f.arrayBuffer()) : null;
  }
  return new Uint8Array(await req.arrayBuffer());
}

export async function handleIcons(req: Request, d: IconDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = FILE.exec(path);
  if (m && (req.method === "GET" || req.method === "HEAD")) {
    const f = Bun.file(join(d.dir, `${m[1]}.png`));
    return (await f.exists()) ? new Response(req.method === "HEAD" ? null : f, { headers: SERVE_HEADERS }) : errorResponse(404, "not_found", "Icon not found");
  }
  if (path !== "/v1/icons" || req.method !== "POST") return null;

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  if (Number(req.headers.get("content-length") ?? 0) > ICON_MAX_BYTES + MULTIPART_OVERHEAD) return errorResponse(413, "too_large", `icon is over ${ICON_MAX_BYTES} bytes`);
  const raw = await uploaded(req);
  if (!raw) return errorResponse(400, "bad_body", 'send the PNG as the body or as multipart field "file"');
  try {
    const png = sanitizePng(raw);
    const sha256 = sha256Hex(png);
    mkdirSync(d.dir, { recursive: true });
    await Bun.write(join(d.dir, `${sha256}.png`), png);
    return Response.json({ sha256, iconKind: "png", iconRef: sha256, url: `/assets/icons/${sha256}.png` }, { status: 201 });
  } catch (e) {
    if (e instanceof PngError) return errorResponse(400, "bad_icon", e.message);
    throw e;
  }
}
