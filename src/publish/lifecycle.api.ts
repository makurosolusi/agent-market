/** Bot lifecycle routes: archive, unarchive, delete (owner or admin) and restore (admin). Handler module: returns null for any other path. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { isAdmin } from "../auth/roles.ts";
import { archiveAgent, deleteAgent, getAgent, restoreAgent, unarchiveAgent, DELETE_RETENTION_DAYS } from "../db/index.ts";
import { fail, readBody, type PublishDeps } from "./publish.http.ts";

const ROUTE = /^\/v1\/(?:(admin)\/)?agents\/([^/]+)\/([^/]+)(?:\/(archive|unarchive|restore))?$/;

/**
 * POST /v1/agents/{a}/{s}/archive|unarchive (204; archive hides the bot, installs keep working),
 * DELETE /v1/agents/{a}/{s} `{confirm: "<slug>"}` (204; soft delete, revoked in /v1/index, slug reserved 30 days),
 * POST /v1/admin/agents/{a}/{s}/restore (admin; 204, or 409 `not_restorable` after the retention window).
 */
export async function handleLifecycle(req: Request, d: PublishDeps): Promise<Response | null> {
  const m = ROUTE.exec(new URL(req.url).pathname);
  if (!m) return null;
  const [, admin, handle, slug, action] = m;
  const verb = admin ? (action === "restore" && req.method === "POST" ? "restore" : null) : action ? (action !== "restore" && req.method === "POST" ? action : null) : req.method === "DELETE" ? "delete" : null;
  if (!verb) return null;

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  const limited = d.limits?.check("publish", p.user.id, d.now());
  if (limited) return limited;
  if (verb === "restore" && !isAdmin(p.user)) return fail(403, "forbidden", "Only an admin can restore a deleted bot");

  const agent = getAgent(d.db, decodeURIComponent(handle!), decodeURIComponent(slug!));
  if (!agent || (agent.status === "removed" && verb !== "restore")) return fail(404, "not_found", "Agent not found");
  if (verb !== "restore" && agent.authorId !== p.user.id && !isAdmin(p.user)) return fail(403, "forbidden", "Only the author or an admin can change this bot");

  if (verb === "archive" && !agent.archivedAt) archiveAgent(d.db, agent.id, p.user.id);
  else if (verb === "unarchive" && agent.archivedAt) unarchiveAgent(d.db, agent.id, p.user.id);
  else if (verb === "restore" && !restoreAgent(d.db, { agentId: agent.id, actorId: p.user.id, now: d.now() }))
    return fail(409, "not_restorable", `Only a bot deleted in the last ${DELETE_RETENTION_DAYS} days can be restored`);
  else if (verb === "delete") {
    const body = await readBody(req);
    if (body instanceof Response) return body;
    if (body.confirm !== agent.slug) return fail(400, "confirm_mismatch", "Type the bot's slug to confirm the delete", { field: "confirm" });
    deleteAgent(d.db, { agentId: agent.id, actorId: p.user.id, byAuthor: agent.authorId === p.user.id });
  }
  return new Response(null, { status: 204 });
}
