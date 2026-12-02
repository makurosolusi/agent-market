import type { Database } from "bun:sqlite";
import { flagOn } from "../dev/flags.api.ts";

export const MAINTENANCE_MESSAGE = "The market is in maintenance mode; changes are paused.";

/** GET /v1/status (public, never cached): `{maintenance, message?}`; the site shows a banner while maintenance is on. */
export function statusApi(db: Database, env: Record<string, string | undefined>): Response {
  const maintenance = flagOn(db, env, "MAINTENANCE");
  return Response.json(maintenance ? { maintenance, message: MAINTENANCE_MESSAGE } : { maintenance }, { headers: { "Cache-Control": "no-store" } });
}
