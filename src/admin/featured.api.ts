/**
 * Featured bots (plan accounts-roles §5):
 *   GET /v1/featured         public (served by the router from listFeatured): listed featured agents in rank order, `{items: AgentSummary[]}`
 *   PUT /v1/admin/featured   admin: replace the whole ordered list, `{ids: ["author/slug", ...]}`
 */
import type { Database } from "bun:sqlite";
import { agentIdOf, toSummary } from "../api/agents.map.ts";
import { getAgent, getAgentById, logModeration, nowIso, type Agent } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { requireStaff, type StaffDeps } from "./admin.guard.ts";

/** One shelf on /market. */
export const FEATURED_MAX = 24;

/** Featured agents that are still listed, in rank order. */
export function listFeatured(db: Database) {
  const ids = db.query("SELECT agent_id AS id FROM featured ORDER BY rank LIMIT ?").all(FEATURED_MAX) as { id: number }[];
  // ponytail: one lookup per row, bounded by FEATURED_MAX; join in the repository if the shelf grows
  return ids.map((r) => getAgentById(db, r.id)).filter((a) => a?.status === "listed" && !a.archivedAt && a.latestVersion).map((a) => toSummary(a!));
}

export async function handleFeatured(req: Request, d: StaffDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (path !== "/v1/admin/featured") return null;
  if (req.method !== "PUT") return fail(405, "method_not_allowed", "Method not allowed");
  const p = requireStaff(req, d, "admin");
  if (p instanceof Response) return p;
  const b = await readBody(req);
  if (b instanceof Response) return b;
  if (!Array.isArray(b.ids) || b.ids.length > FEATURED_MAX || !b.ids.every((x) => typeof x === "string")) {
    return fail(400, "bad_field", `ids: up to ${FEATURED_MAX} "author/slug" strings`, { field: "ids" });
  }
  const agents: Agent[] = [];
  for (const id of new Set(b.ids as string[])) {
    const [author = "", slug = ""] = id.split("/");
    const a = getAgent(d.db, author, slug);
    if (!a || a.status !== "listed" || a.archivedAt) return fail(404, "not_found", `No listed agent ${id}`, { field: "ids" });
    agents.push(a);
  }
  d.db.transaction(() => {
    d.db.query("DELETE FROM featured").run();
    const ins = d.db.query("INSERT INTO featured (agent_id, rank, added_by, added_at) VALUES (?, ?, ?, ?)");
    agents.forEach((a, i) => ins.run(a.id, i, p.user.id, nowIso()));
    logModeration(d.db, { actorId: p.user.id, action: "featured.set", targetKind: "featured", targetId: 0, reason: agents.map(agentIdOf).join(", ").slice(0, 500) });
  })();
  return Response.json({ items: listFeatured(d.db) });
}
