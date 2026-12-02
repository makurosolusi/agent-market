/** Author-facing publish routes (plan 5.2). Handler module: server.ts calls it and falls through on null. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { ContractError, httpUrl, KEBAB, license, str } from "../contract/contract.check.ts";
import { createAgent, getAgent, yankVersion } from "../db/index.ts";
import type { LintMeta } from "./agent.lint.ts";
import { fail, failFrom, readBody, type PublishDeps } from "./publish.http.ts";
import { checkAgent, publishAgentVersion, refusal } from "./publish.service.ts";

const SLUG_MAX = 64;
const TAGS_MAX = 10;
const TAG_MAX = 32;
const YANK_REASON_MAX = 500;
const VERSIONS_PATH = /^\/v1\/agents\/([^/]+)\/([^/]+)\/versions(?:\/([^/]+)\/yank)?$/;

const metaOf = (b: Record<string, unknown>): LintMeta => {
  const m = (typeof b.meta === "object" && b.meta ? b.meta : {}) as Record<string, unknown>;
  return {
    license: typeof m.license === "string" ? m.license : undefined,
    mcpJustification: typeof m.mcpJustification === "string" ? m.mcpJustification : undefined,
    type: typeof m.type === "string" ? m.type : undefined,
    price: m.price,
  };
};

/**
 * Routes: POST /v1/publish/lint, POST /v1/agents, POST /v1/agents/{a}/{s}/versions, POST .../versions/{v}/yank.
 * Returns null for any other path or method. Needs a session (with Origin) or a Bearer token with scope `publish`.
 */
export async function handlePublish(req: Request, d: PublishDeps): Promise<Response | null> {
  if (req.method !== "POST") return null;
  const path = new URL(req.url).pathname;
  const vm = VERSIONS_PATH.exec(path);
  if (path !== "/v1/publish/lint" && path !== "/v1/agents" && !vm) return null;

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  const limited = path === "/v1/publish/lint" ? null : d.limits?.check("publish", p.user.id, d.now());
  if (limited) return limited;
  const body = await readBody(req);
  if (body instanceof Response) return body;

  if (path === "/v1/publish/lint") {
    if (typeof body.agentMd !== "string") return fail(400, "bad_field", "agentMd must be a string", { field: "agentMd" });
    const { lint, scan } = checkAgent(body.agentMd, metaOf(body));
    const refused = refusal(lint, scan);
    return Response.json({
      ok: !refused, error: refused ? { code: refused.code, message: refused.message, field: refused.field, line: refused.line } : null,
      issues: lint.issues, scan, reviewReasons: lint.reviewReasons, quality: lint.quality, tools: lint.tools,
    });
  }

  if (path === "/v1/agents") {
    let a;
    try {
      const slug = str(body.slug, "slug", { max: SLUG_MAX, pattern: KEBAB });
      const tags = Array.isArray(body.tags) ? body.tags.map((t, i) => str(t, `tags[${i}]`, { max: TAG_MAX })) : [];
      if (tags.length > TAGS_MAX) throw new ContractError("tags", `at most ${TAGS_MAX} tags`);
      const m = metaOf({ meta: { type: body.type, price: body.price } });
      if (m.type !== undefined && m.type !== "worker") throw new ContractError("type", 'only type "worker" is accepted in v1');
      if (m.price !== undefined && m.price !== null && m.price !== 0) throw new ContractError("price", "agents are free in v1");
      if (getAgent(d.db, p.user.handle, slug)) return fail(409, "slug_taken", `you already have an agent "${slug}"`, { field: "slug" });
      a = createAgent(d.db, {
        authorId: p.user.id, slug, title: str(body.title, "title", { max: 80 }), summary: str(body.summary, "summary", { max: 280 }),
        category: str(body.category, "category", { max: 40, pattern: KEBAB }), tags, license: license(body.license, "license"),
        homepage: body.homepage == null ? null : httpUrl(body.homepage, "homepage"),
        repository: body.repository == null ? null : httpUrl(body.repository, "repository"),
      });
    } catch (e) {
      if (e instanceof ContractError) return fail(400, "bad_field", e.message, { field: e.path });
      throw e;
    }
    return Response.json({ id: `${a.authorHandle}/${a.slug}`, status: a.status }, { status: 201 });
  }

  const [, handle, slug, version] = vm!;
  const agent = getAgent(d.db, decodeURIComponent(handle!), decodeURIComponent(slug!));
  if (!agent || agent.status === "removed") return fail(404, "not_found", "Agent not found");
  const mod = p.user.role === "moderator" || p.user.role === "admin";
  const own = agent.authorId === p.user.id;

  if (version === undefined) {
    if (!own) return fail(403, "forbidden", "Only the author can publish versions");
    if (typeof body.agentMd !== "string") return fail(400, "bad_field", "agentMd must be a string", { field: "agentMd" });
    if (typeof body.version !== "string") return fail(400, "bad_field", "version must be a string", { field: "version" });
    const changelog = typeof body.changelog === "string" ? body.changelog.slice(0, 2000) : "";
    const out = await publishAgentVersion(d.db, d.signer, agent, { agentMd: body.agentMd, version: body.version, changelog, meta: metaOf(body) }, new Date(d.now()));
    if (!out.ok) return failFrom(out.error);
    const v = out.result.version;
    return Response.json(
      { id: `${agent.authorHandle}/${agent.slug}`, version: v.version, sha256: v.sha256, status: out.result.queued ? "review" : "listed", reasons: out.result.reasons, quality: v.qualityScore, warnings: out.scan.findings },
      { status: out.result.queued ? 202 : 201 },
    );
  }

  // yank: author or moderator
  if (!own && !mod) return fail(403, "forbidden", "Only the author or a moderator can yank");
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason || reason.length > YANK_REASON_MAX) return fail(400, "bad_field", `reason 1-${YANK_REASON_MAX} chars`, { field: "reason" });
  const v = decodeURIComponent(version);
  if (!hasVersion(d, agent.id, v)) return fail(404, "not_found", "Version not found");
  yankVersion(d.db, { agentId: agent.id, version: v, actorId: p.user.id, reason });
  return new Response(null, { status: 204 });
}

function hasVersion(d: PublishDeps, agentId: number, v: string): boolean {
  return d.db.query("SELECT 1 FROM agent_versions WHERE agent_id = ? AND version = ?").get(agentId, v) !== null;
}
