/**
 * Admin-only bundle reads for the review queue, for any version (queued and rejected included):
 *   GET /v1/admin/agents/{author}/{slug}/versions/{v}/files            -> {files: BundleFile[]}
 *   GET /v1/admin/agents/{author}/{slug}/versions/{v}/files/{path...}  -> the file as text/plain, nosniff, no-store
 * Lookups are database keys only, so `..` or an encoded traversal matches nothing and answers 404.
 */
import { getAgent, getVersion, getVersionFile, getVersionFiles } from "../db/index.ts";
import { fail } from "../publish/publish.http.ts";
import { requireStaff, type StaffDeps } from "../admin/admin.guard.ts";
import { isVersion } from "./api.params.ts";

const ROUTE = "/v1/admin/agents/";

export function handleAdminFiles(req: Request, d: StaffDeps): Response | null {
  const path = new URL(req.url).pathname;
  if (!path.startsWith(ROUTE)) return null;
  const seg = path.slice(ROUTE.length).split("/").map((s) => { try { return decodeURIComponent(s); } catch { return "\0"; } });
  const [author = "", slug = "", kind, version = "", files, ...rest] = seg;
  if (kind !== "versions" || files !== "files" || seg.length < 5) return null;
  if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "method_not_allowed", "Method not allowed");
  const p = requireStaff(req, d, "admin");
  if (p instanceof Response) return p;

  const a = getAgent(d.db, author, slug);
  const v = a && isVersion(version) ? getVersion(d.db, a.id, version, true) : null;
  if (!v) return fail(404, "not_found", `No version ${version} of ${author}/${slug}`);
  if (!rest.length) return Response.json({ files: getVersionFiles(d.db, v.id) }, { headers: { "Cache-Control": "no-store" } });
  const f = getVersionFile(d.db, v.id, rest.join("/"));
  if (!f) return fail(404, "not_found", `No file ${rest.join("/")} in ${author}/${slug}@${version}`);
  return new Response(f.body, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
}
