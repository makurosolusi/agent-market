/** Account roles (plan accounts-roles §1). Every role check in the server goes through this file. */
export const ROLES = ["user", "admin", "super_admin"] as const;
export type Role = (typeof ROLES)[number];

type Who = { role: Role } | null | undefined;

/** admin or super_admin: may moderate (review queue, reports, hide, yank). */
export const isAdmin = (u: Who): boolean => u?.role === "admin" || u?.role === "super_admin";
export const isSuperAdmin = (u: Who): boolean => u?.role === "super_admin";

const under = (path: string, base: string): boolean => path === base || path.startsWith(`${base}/`);

/** Whether `u` (null = anonymous) may open a page path. Public pages are open; /login and /setup are handled by their own redirects. */
export function canOpen(u: Who, path: string): boolean {
  if (under(path, "/dev")) return isSuperAdmin(u);
  if (under(path, "/admin")) return isAdmin(u);
  if (under(path, "/build") || under(path, "/profile")) return !!u;
  return true;
}

/** Landing page after sign-in when there is no usable `next`. */
export const homeFor = (u: Who): string => (isAdmin(u) ? "/admin" : "/market");
