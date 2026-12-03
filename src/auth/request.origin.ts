import type { AuthConfig } from "./auth.config.ts";

const first = (v: string | null): string | null => v?.split(",")[0]?.trim() || null;

/** The address the browser used: Host (or X-Forwarded-Host) and X-Forwarded-Proto when behind a reverse proxy. */
export function requestOrigin(req: Request): string {
  const u = new URL(req.url);
  const host = first(req.headers.get("x-forwarded-host")) ?? first(req.headers.get("host")) ?? u.host;
  const proto = first(req.headers.get("x-forwarded-proto")) ?? u.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/**
 * A 302 to the same path on PUBLIC_ORIGIN when the browser started on another host, else null.
 * Only the host is compared: a scheme difference alone is a proxy that does not send X-Forwarded-Proto,
 * and redirecting on it would loop. The destination is always our configured origin, so spoofed headers cannot steer it.
 */
export function toPublicOrigin(req: Request, cfg: AuthConfig): Response | null {
  const seen = new URL(requestOrigin(req));
  if (seen.host === new URL(cfg.origin).host) return null;
  const u = new URL(req.url);
  return Response.redirect(cfg.origin + u.pathname + u.search, 302);
}
