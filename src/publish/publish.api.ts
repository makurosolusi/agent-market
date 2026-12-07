/** Author-facing publish routes (plan 5.2). Handler module: server.ts calls it and falls through on null. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { isAdmin } from "../auth/roles.ts";
import { ContractError, httpUrl, KEBAB, license, str } from "../contract/contract.check.ts";
import { createAgent, DELETE_RETENTION_DAYS, getAgent, slugState, updateListing, yankVersion, type ListingPatch } from "../db/index.ts";
import { BOT_REF_PREFIX, botRef, curatedRef } from "../icons/icon.curated.ts";
import type { LintMeta } from "./agent.lint.ts";
import { parseFilesField } from "./bundle.lint.ts";
import { reviewRequired } from "../settings/settings.store.ts";
import { fail, failFrom, MAX_PUBLISH_BODY_BYTES, readBody, type PublishDeps } from "./publish.http.ts";
import { checkAgent, publishAgentVersion, refusal } from "./publish.service.ts";

const SLUG_MAX = 64;
const TAGS_MAX = 10;
const TAG_MAX = 32;
const YANK_REASON_MAX = 500;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const AGENT_PATH = /^\/v1\/agents\/([^/]+)\/([^/]+)$/;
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
 * Icon fields: `iconKind` "bot" needs `iconRef` "<bot-id>:<color>" (BOT_ICON_IDS), "curated" "<lucide-id>:<color>" from the curated set,
 * "png" the sha256 returned by POST /v1/icons. A bot icon is stored as curated "bot:<id>:<color>" (see storedIcon).
 */
function iconFields(b: Record<string, unknown>): Pick<ListingPatch, "iconKind" | "iconRef"> {
  if (b.iconKind === undefined && b.iconRef === undefined) return {};
  if (b.iconKind === "bot") {
    const [name, color, ...rest] = String(b.iconRef).split(":");
    if (rest.length || !botRef(name, color)) throw new ContractError("iconRef", 'bot icons use "<bot-id>:<color>" from the bot collection');
    return { iconKind: "curated", iconRef: `${BOT_REF_PREFIX}${b.iconRef}` };
  }
  if (b.iconKind === "curated") {
    const [name, color, ...rest] = String(b.iconRef).split(":");
    if (rest.length || !curatedRef(name, color)) throw new ContractError("iconRef", 'curated icons use "<icon>:<color>" from the curated set');
  } else if (b.iconKind === "png") {
    if (typeof b.iconRef !== "string" || !SHA256_HEX.test(b.iconRef)) throw new ContractError("iconRef", "png icons use the sha256 returned by POST /v1/icons");
  } else throw new ContractError("iconKind", 'iconKind must be "bot", "curated" or "png"');
  return { iconKind: b.iconKind, iconRef: b.iconRef as string };
}

/** Validated listing fields; on create (`full`) title, summary, category and license are required, on PATCH every field is optional. */
function listingFields(b: Record<string, unknown>, full: boolean): ListingPatch {
  const pick = <T>(k: string, f: (v: unknown) => T): T | undefined => (b[k] === undefined && !full ? undefined : f(b[k]));
  const tags = pick("tags", (v) => {
    const t = Array.isArray(v) ? v.map((x, i) => str(x, `tags[${i}]`, { max: TAG_MAX })) : [];
    if (t.length > TAGS_MAX) throw new ContractError("tags", `at most ${TAGS_MAX} tags`);
    return t;
  });
  const link = (k: "homepage" | "repository") => (b[k] === undefined ? undefined : b[k] === null ? null : httpUrl(b[k], k));
  return {
    title: pick("title", (v) => str(v, "title", { max: 80 })), summary: pick("summary", (v) => str(v, "summary", { max: 280 })),
    category: pick("category", (v) => str(v, "category", { max: 40, pattern: KEBAB })), tags,
    license: pick("license", (v) => license(v, "license")), homepage: link("homepage"), repository: link("repository"), ...iconFields(b),
  };
}

/**
 * Routes: PATCH /v1/agents/{a}/{s} (owner: title, summary, category, tags, license, links, icon), POST /v1/publish/lint, POST /v1/agents, POST /v1/agents/{a}/{s}/versions, POST .../versions/{v}/yank.
 * Returns null for any other path or method. Needs a session (with Origin) or a Bearer token with scope `publish`.
 */
export async function handlePublish(req: Request, d: PublishDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const am = req.method === "PATCH" ? AGENT_PATH.exec(path) : null;
  if (req.method !== "POST" && !am) return null;
  const vm = VERSIONS_PATH.exec(path);
  if (!am && path !== "/v1/publish/lint" && path !== "/v1/agents" && !vm) return null;

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  const limited = path === "/v1/publish/lint" ? null : d.limits?.check(path === "/v1/agents" ? "create" : "publish", p.user.id, d.now());
  if (limited) return limited;
  const isPublishRoute = path === "/v1/publish/lint" || (!!vm && vm[3] === undefined);
  const body = await readBody(req, isPublishRoute ? MAX_PUBLISH_BODY_BYTES : undefined);
  if (body instanceof Response) return body;

  if (path === "/v1/publish/lint") {
    if (typeof body.agentMd !== "string") return fail(400, "bad_field", "agentMd must be a string", { field: "agentMd" });
    const files = parseFilesField(body.files);
    if (typeof files === "string") return fail(400, "bad_field", files, { field: "files" });
    const { lint, scan, bundle } = checkAgent(body.agentMd, metaOf(body), files);
    const refused = refusal(lint, scan);
    return Response.json({
      ok: !refused, error: refused ? { code: refused.code, message: refused.message, field: refused.field, line: refused.line } : null,
      issues: lint.issues, scan, bundleWarnings: bundle.warnings, reviewReasons: lint.reviewReasons, quality: lint.quality, tools: lint.tools,
    });
  }

  if (path === "/v1/agents") {
    let a;
    try {
      const slug = str(body.slug, "slug", { max: SLUG_MAX, pattern: KEBAB });
      const m = metaOf({ meta: { type: body.type, price: body.price } });
      if (m.type !== undefined && m.type !== "worker") throw new ContractError("type", 'only type "worker" is accepted in v1');
      if (m.price !== undefined && m.price !== null && m.price !== 0) throw new ContractError("price", "agents are free in v1");
      const slugAt = slugState(d.db, p.user.id, slug, d.now());
      if (slugAt === "taken") return fail(409, "slug_taken", `you already have an agent "${slug}"`, { field: "slug" });
      if (slugAt === "reserved") return fail(409, "slug_reserved", `"${slug}" belongs to a bot you deleted; it is reserved for ${DELETE_RETENTION_DAYS} days (an admin can restore it)`, { field: "slug" });
      const f = listingFields(body, true);
      a = createAgent(d.db, { authorId: p.user.id, slug, ...f } as Parameters<typeof createAgent>[1]);
    } catch (e) {
      if (e instanceof ContractError) return fail(400, "bad_field", e.message, { field: e.path });
      throw e;
    }
    return Response.json({ id: `${a.authorHandle}/${a.slug}`, status: a.status }, { status: 201 });
  }

  const [, handle, slug, version] = (am ?? vm)!;
  const agent = getAgent(d.db, decodeURIComponent(handle!), decodeURIComponent(slug!));
  if (!agent || agent.status === "removed") return fail(404, "not_found", "Agent not found");
  const mod = isAdmin(p.user);
  const own = agent.authorId === p.user.id;

  if (am) {
    if (!own) return fail(403, "forbidden", "Only the author can edit the listing");
    try {
      updateListing(d.db, agent.id, listingFields(body, false));
    } catch (e) {
      if (e instanceof ContractError) return fail(400, "bad_field", e.message, { field: e.path });
      throw e;
    }
    return new Response(null, { status: 204 });
  }

  if (version === undefined) {
    if (!own) return fail(403, "forbidden", "Only the author can publish versions");
    if (agent.archivedAt) return fail(409, "archived", "This bot is archived; unarchive it before publishing a new version");
    if (typeof body.agentMd !== "string") return fail(400, "bad_field", "agentMd must be a string", { field: "agentMd" });
    if (typeof body.version !== "string") return fail(400, "bad_field", "version must be a string", { field: "version" });
    const files = parseFilesField(body.files);
    if (typeof files === "string") return fail(400, "bad_field", files, { field: "files" });
    const changelog = typeof body.changelog === "string" ? body.changelog.slice(0, 2000) : "";
    const out = await publishAgentVersion(d.db, d.signer, agent, { agentMd: body.agentMd, version: body.version, changelog, meta: metaOf(body), files, staff: mod, requireReview: reviewRequired(d.db) && !mod }, new Date(d.now()));
    if (!out.ok) return failFrom(out.error);
    const v = out.result.version;
    return Response.json(
      { id: `${agent.authorHandle}/${agent.slug}`, version: v.version, sha256: v.sha256, status: out.result.queued ? "review" : "listed", reasons: out.result.reasons, quality: v.qualityScore, warnings: out.scan.findings, bundleWarnings: out.bundle.warnings, files: out.bundle.files },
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
