/** Role guard shared by the /v1/admin/* catalogue routes and every /v1/dev/* route. */
import type { Database } from "bun:sqlite";
import type { AuthConfig } from "../auth/auth.config.ts";
import { csrfBlocked, requireAuth, type Principal } from "../auth/auth.guard.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import { isAdmin, isSuperAdmin } from "../auth/roles.ts";
import { fail } from "../publish/publish.http.ts";

export interface StaffDeps {
  db: Database;
  cfg: AuthConfig;
  store: AuthStore;
  now: () => number;
}

/** The signed-in caller when they hold `need` (CSRF checked for writes), else the 401/403 to send. */
export function requireStaff(req: Request, d: StaffDeps, need: "admin" | "super_admin"): Principal | Response {
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  const ok = need === "admin" ? isAdmin(p.user) : isSuperAdmin(p.user);
  return ok ? p : fail(403, "forbidden", need === "admin" ? "Admin role required" : "Super admin role required");
}
