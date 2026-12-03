import type { AuthConfig } from "./auth.config.ts";

const first = (v: string | null): string | null => v?.split(",")[0]?.trim() || null;

/** The address the browser used: Host (or X-Forwarded-Host) and X-Forwarded-Proto when behind a reverse proxy. A malformed forwarded header falls back to the URL's own origin. */
export function requestOrigin(req: Request): string {
  const u = new URL(req.url);
  const host = first(req.headers.get("x-forwarded-host")) ?? first(req.headers.get("host")) ?? u.host;
  const proto = first(req.headers.get("x-forwarded-proto")) ?? u.protocol.replace(":", "");
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return u.origin; // header like "a b" is not a host: ignore it rather than fail the request
  }
}

/** Query marker on the redirect to PUBLIC_ORIGIN: a proxy that rewrites Host would otherwise bounce the browser forever. */
const REDIRECTED = "_po";

/**
 * A 302 to the same path on PUBLIC_ORIGIN when the browser started on another host, else null.
 * One hop only: a request already carrying the marker proceeds. Only the host is compared: a scheme-only difference
 * is a proxy without X-Forwarded-Proto. The destination is always our configured origin, so spoofed headers cannot steer it.
 */
export function toPublicOrigin(req: Request, cfg: AuthConfig): Response | null {
  const u = new URL(req.url);
  if (u.searchParams.has(REDIRECTED)) return null;
  if (new URL(requestOrigin(req)).host === new URL(cfg.origin).host) return null;
  u.searchParams.set(REDIRECTED, "1");
  return Response.redirect(cfg.origin + u.pathname + u.search, 302);
}
