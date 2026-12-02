/**
 * /dev › Flags, assistant section (super_admin only):
 *   GET /v1/dev/flags/assistant                 `{settings, defaults, overridden}`
 *   PUT /v1/dev/flags/assistant {settings, note?}  partial `{dailyMessagesPerUser, divisionBotsNeedApproval, declinesBeforeBlock}`; one audit row names each key and value
 */
import { logModeration } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { ASSISTANT_DEFAULTS, assistantOverrides, parseAssistantPatch, readAssistantSettings } from "../settings/assistant.settings.ts";
import { setSettings } from "../settings/settings.store.ts";
import { requireStaff, type StaffDeps } from "../admin/admin.guard.ts";

export const ASSISTANT_FLAGS_PATH = "/v1/dev/flags/assistant";
const NOTE_MAX = 500;

export async function handleAssistantFlags(req: Request, d: StaffDeps & { onChange?: () => void }): Promise<Response> {
  const p = requireStaff(req, d, "super_admin");
  if (p instanceof Response) return p;
  const view = () => Response.json({ settings: readAssistantSettings(d.db), defaults: ASSISTANT_DEFAULTS, overridden: assistantOverrides(d.db) });
  if (req.method === "GET") return view();
  if (req.method !== "PUT") return fail(405, "method_not_allowed", "Method not allowed");
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const parsed = parseAssistantPatch(b.settings);
  if (!parsed.ok) return fail(400, "bad_field", parsed.message, { field: parsed.field });
  const note = typeof b.note === "string" ? b.note.trim().slice(0, NOTE_MAX) : "";
  const changes = Object.entries(parsed.values).map(([k, v]) => `${k}=${v}`).join(", ");
  d.db.transaction(() => {
    setSettings(d.db, parsed.values);
    if (changes) logModeration(d.db, { actorId: p.user.id, action: "setting.change", targetKind: "setting", targetId: 0, reason: note ? `${changes} (${note})` : changes });
  })();
  d.onChange?.();
  return view();
}
