import type { AuthStore } from "../auth/auth.store.ts";
import type { AuthConfig } from "../auth/auth.config.ts";
import type { Database } from "bun:sqlite";
import type { Signer } from "../signing/key.store.ts";
import { handleAdminFiles } from "./admin.files.api.ts";
import { handleCategories } from "../admin/categories.api.ts";
import { handleFeatured } from "../admin/featured.api.ts";
import { handleDevFlags } from "../dev/flags.api.ts";
import { handleDevSystem } from "../dev/system.api.ts";
import { handleDevUsers } from "../dev/users.api.ts";

export interface StaffChainDeps {
  db: Database;
  cfg: AuthConfig;
  store: AuthStore;
  now: () => number;
  signer: Signer;
  env: Record<string, string | undefined>;
  onChange?: () => void;
}

/** Staff-only API routes (categories, featured, /dev users, system, flags): the first handler that matches answers, else null. */
export async function handleStaffApi(req: Request, d: StaffChainDeps): Promise<Response | null> {
  const sd = { db: d.db, cfg: d.cfg, store: d.store, now: d.now };
  return handleAdminFiles(req, sd) ?? (await handleCategories(req, sd)) ?? (await handleFeatured(req, sd)) ?? (await handleDevUsers(req, sd))
    ?? (await handleDevSystem(req, { ...sd, signer: d.signer, env: d.env })) ?? (await handleDevFlags(req, { ...sd, env: d.env, onChange: d.onChange }));
}
