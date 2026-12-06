/** Pack writes and the owner's list: POST /v1/packs (create or new version), PATCH /v1/packs/{a}/{s}, GET /v1/me/packs. Same auth as bot publish. */
import { csrfBlocked, requireAuth } from "../auth/auth.guard.ts";
import { isAdmin, type Role } from "../auth/roles.ts";
import { ContractError, KEBAB, obj, oneOf, str } from "../contract/contract.check.ts";
import { parseRoster } from "../contract/contract.pack.validate.ts";
import { PACK_NAME_MAX, PACK_PURPOSE_MAX, PACK_RULES_MAX } from "../contract/contract.pack.ts";
import { getPack, lastPackStatusActor, logModeration, myPacks, setPackStatus, updatePackListing, type PackStatus } from "../db/index.ts";
import { fail, failFrom, readBody, type PublishDeps } from "../publish/publish.http.ts";
import { toPackSummary } from "./packs.api.ts";
import { publishPack } from "./pack.publish.service.ts";

const SLUG_MAX = 64;
const TAGS_MAX = 10;
const REASON_MAX = 500;
const STATUSES = ["listed", "unlisted", "removed"] as const satisfies readonly PackStatus[];
const PACK_PATH = /^\/v1\/packs\/([^/]+)\/([^/]+)$/;

const category = (v: unknown) => str(v, "category", { max: 32, pattern: KEBAB });
const tagsOf = (v: unknown): string[] => {
  if (!Array.isArray(v) || v.length > TAGS_MAX) throw new ContractError("tags", `tags must be a list of at most ${TAGS_MAX}`);
  return v.map((x, i) => str(x, `tags[${i}]`, { max: 32, pattern: KEBAB }));
};

/** Routes: POST /v1/packs and PATCH /v1/packs/{a}/{s} (author, or an admin for status only). Returns null for any other path or method. */
export async function handlePacks(req: Request, d: PublishDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const pm = req.method === "PATCH" ? PACK_PATH.exec(path) : null;
  if (!pm && !(req.method === "POST" && path === "/v1/packs")) return null;
  const csrf = csrfBlocked(req, d.cfg);
  if (csrf) return csrf;
  const p = requireAuth(req, d.store, d.now(), "publish");
  if (p instanceof Response) return p;
  const limited = d.limits?.check("publish", p.user.id, d.now());
  if (limited) return limited;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  try {
    return pm ? patchPack(d, p.user, decodeURIComponent(pm[1]!), decodeURIComponent(pm[2]!), body) : await postPack(d, p.user, body);
  } catch (e) {
    if (e instanceof ContractError) return fail(400, "bad_field", e.message, { field: e.path });
    throw e;
  }
}

type User = { id: number; handle: string; role: Role };

async function postPack(d: PublishDeps, user: User, b: Record<string, unknown>): Promise<Response> {
  if (!Array.isArray(b.members)) throw new ContractError("members", "members must be a list");
  const members = b.members.map((m, i) => {
    const o = obj(m, `members[${i}]`);
    if (typeof o.id !== "string" || typeof o.version !== "string") throw new ContractError(`members[${i}]`, "each member needs id and version strings");
    return { id: o.id, version: o.version, ...(typeof o.sha256 === "string" ? { sha256: o.sha256 } : {}) };
  });
  const out = await publishPack(d.db, d.signer, {
    authorId: user.id, authorHandle: user.handle, slug: str(b.slug, "slug", { max: SLUG_MAX }), version: str(b.version, "version", { max: 64 }),
    name: str(b.name, "name", { max: PACK_NAME_MAX }), purpose: str(b.purpose, "purpose", { max: PACK_PURPOSE_MAX }),
    rules: b.rules === undefined ? "" : str(b.rules, "rules", { min: 0, max: PACK_RULES_MAX }),
    changelog: typeof b.changelog === "string" ? b.changelog.slice(0, 2000) : "",
    category: b.category === undefined ? undefined : category(b.category), tags: b.tags === undefined ? undefined : tagsOf(b.tags), members,
    roster: b.roster === undefined ? undefined : parseRoster(b.roster),
  }, new Date(d.now()));
  if (!out.ok) return failFrom(out.error);
  return Response.json({ id: `${out.pack.authorHandle}/${out.pack.slug}`, version: out.version.version, status: out.pack.status, warnings: out.warnings }, { status: out.created ? 201 : 200 });
}

function patchPack(d: PublishDeps, user: User, author: string, slug: string, b: Record<string, unknown>): Response {
  const pack = getPack(d.db, author, slug);
  const staff = isAdmin(user);
  if (!pack || (pack.status === "removed" && !staff)) return fail(404, "not_found", `No pack ${author}/${slug}`);
  const owner = pack.authorId === user.id;
  if (!owner && !staff) return fail(403, "forbidden", "Only the author can edit the pack");
  // Admins moderate (list, unlist, remove, relist) but never rewrite someone else's listing.
  if (!owner && (b.category !== undefined || b.tags !== undefined)) return fail(403, "forbidden", "Admins can change a pack's status only");
  const status = b.status === undefined ? undefined : oneOf(b.status, "status", STATUSES);
  // A status an admin set (the last logged change was not the author's) can be lifted only by an admin.
  const by = lastPackStatusActor(d.db, pack.id);
  if (owner && !staff && status === "listed" && pack.status !== "listed" && by !== null && by !== user.id) return fail(403, "forbidden", "An admin set this status; only an admin can list the pack again");
  const listing = { category: b.category === undefined ? undefined : category(b.category), tags: b.tags === undefined ? undefined : tagsOf(b.tags) };
  if (listing.category || listing.tags) updatePackListing(d.db, pack.id, listing);
  if (status && status !== pack.status) {
    setPackStatus(d.db, pack.id, status);
    // An admin's reason (shown in the moderation log) is optional on the wire; the web asks for one.
    const reason = typeof b.reason === "string" && b.reason.trim() ? b.reason.trim().slice(0, REASON_MAX) : null;
    logModeration(d.db, { actorId: user.id, action: `pack.${status}`, targetKind: "pack", targetId: pack.id, reason });
  }
  return new Response(null, { status: 204 });
}

/** GET /v1/me/packs: the signed-in author's packs in every status but removed; `withdrawn` tells them a member needs replacing, `statusBy` who last changed the status ("admin" blocks the author from relisting). */
export function handleMyPacks(req: Request, d: Pick<PublishDeps, "db" | "cfg" | "store" | "now">): Response | null {
  if (new URL(req.url).pathname !== "/v1/me/packs") return null;
  if (req.method !== "GET") return fail(405, "method_not_allowed", "Method not allowed");
  const p = requireAuth(req, d.store, d.now());
  if (p instanceof Response) return p;
  const items = myPacks(d.db, p.user.id).map((x) => {
    const actor = x.status === "listed" ? null : lastPackStatusActor(d.db, x.id);
    return { ...(x.latestVersion ? toPackSummary(x) : { id: `${x.authorHandle}/${x.slug}` }), status: x.status, withdrawn: x.withdrawn, statusBy: actor !== null && actor !== p.user.id ? "admin" : "author" };
  });
  return Response.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}
