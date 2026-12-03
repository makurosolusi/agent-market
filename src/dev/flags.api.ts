/**
 * /dev › Flags (super_admin only, plan accounts-roles §6):
 *   GET /v1/dev/flags                 `{items: [{key, on, fromEnv, isDefault}]}`; isDefault = unset, `on` is the default
 *   PUT /v1/dev/flags/{key} {on, note?}  stores "on"/"off" in settings; an env var pins the flag (409); `note` goes into the audit row
 * /v1/dev/flags/assistant: the build-assistant numbers and switch (assistant.flags.ts).
 * REQUIRE_REVIEW (default off) is stored only, never pinned by env; turning it off approves the bots waiting only for review (`approved` in the PUT answer).
 * MAINTENANCE is read per request (writes answer 503 except for super_admins); the others apply after the API rebuilds.
 */
import type { Database } from "bun:sqlite";
import { approveReviewOnly, logModeration } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { getSetting, localLoginOn, REQUIRE_REVIEW, reviewRequired, setSettings } from "../settings/settings.store.ts";
import { ASSISTANT_FLAGS_PATH, handleAssistantFlags } from "./assistant.flags.ts";
import { requireStaff, type StaffDeps } from "../admin/admin.guard.ts";

export const FLAGS = ["MAINTENANCE", "GITHUB_LOGIN", "LOCAL_LOGIN", REQUIRE_REVIEW] as const;
type Flag = (typeof FLAGS)[number];
type Env = Record<string, string | undefined>;
const NOTE_MAX = 500;

export interface FlagsDeps extends StaffDeps {
  env: Env;
  /** Rebuilds the API from the new settings (server.ts); omitted in tests. */
  onChange?: () => void;
}

/** A flag is on when its env var (which wins) or stored setting is "on". Unset LOCAL_LOGIN is on only while local password accounts exist. */
export const flagOn = (db: Database, env: Env, key: Flag): boolean =>
  key === "LOCAL_LOGIN" ? localLoginOn(db, env) : key === REQUIRE_REVIEW ? reviewRequired(db) : (env[key] || getSetting(db, key)) === "on";

const pinnedByEnv = (env: Env, key: Flag): boolean => key !== REQUIRE_REVIEW && !!env[key];

export async function handleDevFlags(req: Request, d: FlagsDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (path === ASSISTANT_FLAGS_PATH) return handleAssistantFlags(req, d);
  const m = /^\/v1\/dev\/flags(?:\/([A-Z_]+))?$/.exec(path);
  if (!m) return null;
  const p = requireStaff(req, d, "super_admin");
  if (p instanceof Response) return p;
  const key = m[1] as Flag | undefined;
  if (!key) {
    if (req.method !== "GET") return fail(405, "method_not_allowed", "Method not allowed");
    return Response.json({ items: FLAGS.map((k) => ({ key: k, on: flagOn(d.db, d.env, k), fromEnv: pinnedByEnv(d.env, k), isDefault: !pinnedByEnv(d.env, k) && getSetting(d.db, k) === null })) });
  }
  if (req.method !== "PUT") return fail(405, "method_not_allowed", "Method not allowed");
  if (!FLAGS.includes(key)) return fail(404, "not_found", `Unknown flag ${key}`);
  if (pinnedByEnv(d.env, key)) return fail(409, "pinned_by_env", `${key} is set by an environment variable`);
  const b = await readBody(req);
  if (b instanceof Response) return b;
  if (typeof b.on !== "boolean") return fail(400, "bad_field", "on must be true or false", { field: "on" });
  const note = typeof b.note === "string" ? b.note.trim().slice(0, NOTE_MAX) : "";
  const approved = d.db.transaction(() => {
    setSettings(d.db, { [key]: b.on ? "on" : "off" });
    logModeration(d.db, { actorId: p.user.id, action: "setting.change", targetKind: "setting", targetId: 0, reason: note ? `${key}: ${note}` : key });
    return key === REQUIRE_REVIEW && !b.on ? approveReviewOnly(d.db, p.user.id) : undefined;
  })();
  d.onChange?.();
  return Response.json({ key, on: b.on, fromEnv: false, isDefault: false, ...(approved === undefined ? {} : { approved }) });
}
