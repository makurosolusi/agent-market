/** Authenticated social writes: reviews, comments, reports and moderator hide/unhide (plan 5.2). */
import { csrfBlocked, requireAuth, type Principal } from "../auth/auth.guard.ts";
import { isAdmin } from "../auth/roles.ts";
import { addComment, editComment, getAgent, getAgentById, getUserByHandle, logModeration, REPORT_REASONS, createReport, setCommentHidden, setReviewHidden, upsertReview, type TargetKind } from "../db/index.ts";
import { findAgent } from "../api/agents.api.ts";
import { isHandle, isSlug, isVersion } from "../api/api.params.ts";
import { fail, readBody, type PublishDeps } from "../publish/publish.http.ts";
import type { WriteKind } from "../auth/write.limit.ts";

export type SocialDeps = Omit<PublishDeps, "signer">;

const REVIEW_PATH = /^\/v1\/agents\/([^/]+)\/([^/]+)\/review$/;
const COMMENTS_PATH = /^\/v1\/agents\/([^/]+)\/([^/]+)\/comments$/;
const ITEM_PATH = /^\/v1\/(comments|reviews)\/(\d+)(?:\/(hide|unhide))?$/;
const NOTE_MAX = 500;
const TARGET_KINDS: readonly TargetKind[] = ["agent", "version", "review", "comment", "user"];

const dec = (s: string): string => { try { return decodeURIComponent(s); } catch { return ""; } };

/**
 * PUT /v1/agents/{a}/{s}/review, POST /v1/agents/{a}/{s}/comments, PATCH /v1/comments/{id},
 * POST /v1/{comments|reviews}/{id}/hide|unhide (moderator), POST /v1/reports. Returns null for other paths.
 */
export async function handleSocial(req: Request, d: SocialDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const rv = REVIEW_PATH.exec(path), cm = COMMENTS_PATH.exec(path), item = ITEM_PATH.exec(path);
  const kind: WriteKind | null = rv ? "review" : cm || item ? "comment" : path === "/v1/reports" ? "report" : null;
  if (!kind) return null;
  const allowed = rv ? "PUT" : item ? (item[3] ? "POST" : item[1] === "comments" ? "PATCH" : "") : "POST";
  if (req.method !== allowed) return fail(405, "method_not_allowed", "Method not allowed");

  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;

  if (item?.[3]) return moderate(req, d, p, item[1] as "comments" | "reviews", Number(item[2]), item[3] === "hide");
  const limited = d.limits?.check(kind, p.user.id, d.now());
  if (limited) return limited;
  const body = await readBody(req);
  if (body instanceof Response) return body;

  try {
    if (rv) return review(d, p, dec(rv[1]!), dec(rv[2]!), body);
    if (cm) return comment(d, p, dec(cm[1]!), dec(cm[2]!), body);
    if (item) return editOwn(d, p, Number(item[2]), body);
    return report(d, p, body);
  } catch (e) {
    if (e instanceof RangeError) return fail(400, "bad_field", e.message);
    throw e;
  }
}

function review(d: SocialDeps, p: Principal, author: string, slug: string, b: Record<string, unknown>): Response {
  const a = findAgent(d.db, author, slug);
  if (!a) return fail(404, "not_found", "Agent not found");
  if (a.authorId === p.user.id) return fail(403, "forbidden", "You cannot review your own agent");
  if (typeof b.rating !== "number") return fail(400, "bad_field", "rating must be a number 1-5", { field: "rating" });
  if (b.body !== undefined && typeof b.body !== "string") return fail(400, "bad_field", "body must be a string", { field: "body" });
  upsertReview(d.db, { agentId: a.id, userId: p.user.id, rating: b.rating, body: b.body as string | undefined, version: a.latestVersion });
  const now = getAgentById(d.db, a.id)!;
  return Response.json({ rating: { average: now.ratingCount > 0 ? now.ratingAvg : null, count: now.ratingCount } });
}

function comment(d: SocialDeps, p: Principal, author: string, slug: string, b: Record<string, unknown>): Response {
  const a = findAgent(d.db, author, slug);
  if (!a) return fail(404, "not_found", "Agent not found");
  if (typeof b.body !== "string") return fail(400, "bad_field", "body must be a string", { field: "body" });
  const parentId = b.parentId == null ? null : Number(b.parentId);
  if (parentId !== null && !Number.isInteger(parentId)) return fail(400, "bad_field", "parentId must be a comment id", { field: "parentId" });
  try {
    return Response.json({ id: String(addComment(d.db, { agentId: a.id, userId: p.user.id, body: b.body, parentId })) }, { status: 201 });
  } catch (e) {
    if (e instanceof RangeError || /parent|one level/.test((e as Error).message)) return fail(400, "bad_field", (e as Error).message, { field: e instanceof RangeError ? "body" : "parentId" });
    throw e;
  }
}

function editOwn(d: SocialDeps, p: Principal, id: number, b: Record<string, unknown>): Response {
  if (typeof b.body !== "string") return fail(400, "bad_field", "body must be a string", { field: "body" });
  return editComment(d.db, id, p.user.id, b.body) ? new Response(null, { status: 204 }) : fail(404, "not_found", "No such comment of yours");
}

/** Moderator hide/unhide of a comment or review; logged. Not rate-limited (moderators are trusted, and it is not user content). */
async function moderate(req: Request, d: SocialDeps, p: Principal, what: "comments" | "reviews", id: number, hide: boolean): Promise<Response> {
  if (!isAdmin(p.user)) return fail(403, "forbidden", "Moderator role required");
  const table = what === "comments" ? "comments" : "reviews";
  if (!d.db.query(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) return fail(404, "not_found", `${what.slice(0, -1)} not found`);
  const b = await readBody(req);
  const reason = !(b instanceof Response) && typeof b.reason === "string" ? b.reason.trim().slice(0, NOTE_MAX) : null;
  if (what === "comments") setCommentHidden(d.db, id, hide);
  else setReviewHidden(d.db, id, hide);
  logModeration(d.db, { actorId: p.user.id, action: `${hide ? "hide" : "unhide"}-${what.slice(0, -1)}`, targetKind: what.slice(0, -1), targetId: id, reason });
  return new Response(null, { status: 204 });
}

/** Resolves a public target reference to its numeric row id: agent "a/s", version "a/s@1.0.0", review/comment "12", user "handle". */
function resolveTarget(d: SocialDeps, kind: TargetKind, ref: string): number | null {
  if (kind === "review" || kind === "comment") {
    return /^\d+$/.test(ref) && d.db.query(`SELECT 1 FROM ${kind}s WHERE id = ?`).get(Number(ref)) ? Number(ref) : null;
  }
  if (kind === "user") return isHandle(ref) ? (getUserByHandle(d.db, ref)?.id ?? null) : null;
  const [id, v] = ref.split("@");
  const [author, slug] = (id ?? "").split("/");
  if (!author || !slug || !isHandle(author) || !isSlug(slug)) return null;
  const a = getAgent(d.db, author, slug);
  if (!a || a.status === "removed") return null;
  if (kind === "agent") return v === undefined ? a.id : null;
  if (v === undefined || !isVersion(v)) return null;
  return (d.db.query("SELECT id FROM agent_versions WHERE agent_id = ? AND version = ?").get(a.id, v) as { id: number } | null)?.id ?? null;
}

function report(d: SocialDeps, p: Principal, b: Record<string, unknown>): Response {
  const kind = b.kind as TargetKind;
  if (!TARGET_KINDS.includes(kind)) return fail(400, "bad_field", `kind must be one of ${TARGET_KINDS.join(", ")}`, { field: "kind" });
  if (typeof b.target !== "string") return fail(400, "bad_field", "target must be a string", { field: "target" });
  if (!REPORT_REASONS.includes(b.reason as never)) return fail(400, "bad_field", `reason must be one of ${REPORT_REASONS.join(", ")}`, { field: "reason" });
  if (b.note !== undefined && (typeof b.note !== "string" || b.note.length > NOTE_MAX)) return fail(400, "bad_field", `note must be a string up to ${NOTE_MAX} chars`, { field: "note" });
  const targetId = resolveTarget(d, kind, b.target);
  if (targetId === null) return fail(404, "not_found", "Report target not found");
  const r = createReport(d.db, { targetKind: kind, targetId, reporterId: p.user.id, reason: b.reason as never, note: b.note as string | undefined });
  return Response.json({ id: r.id === null ? null : String(r.id) }, { status: 201 });
}
