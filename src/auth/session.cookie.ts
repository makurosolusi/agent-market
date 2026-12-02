// __Host- prefix forces Secure + Path=/ + no Domain, so subdomains cannot overwrite the cookie.
export const SESSION_COOKIE = "__Host-session";
export const TX_COOKIE = "__Host-oauth_tx";
/** One-time super-admin claim set by the wizard's Finish (or the console claim link); see src/settings/setup.claim.ts. */
export const CLAIM_COOKIE = "__Host-setup_claim";

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export const setCookie = (name: string, value: string, maxAgeSec: number): string =>
  `${name}=${value}; Max-Age=${maxAgeSec}; Path=/; HttpOnly; Secure; SameSite=Lax`;

export const clearCookie = (name: string): string => setCookie(name, "", 0);
