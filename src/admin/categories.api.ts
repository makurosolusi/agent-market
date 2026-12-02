/**
 * Browse categories (plan accounts-roles §5):
 *   GET /v1/categories                public (served by the router from listCategories): `{items: [{slug, label, botIcon}]}`
 *   GET /v1/admin/categories          admin: all, with `sort` and `hidden`
 *   PUT /v1/admin/categories/{slug}   admin: create or change `{label, botIcon?, sort?, hidden?}`
 * Agents keep `category` as a free string; this table only drives the chips.
 */
import type { Database } from "bun:sqlite";
import { BOT_ICON_IDS } from "../contract/contract.types.ts";
import { logModeration, nowIso } from "../db/index.ts";
import { fail, readBody } from "../publish/publish.http.ts";
import { requireStaff, type StaffDeps } from "./admin.guard.ts";

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const LABEL_MAX = 40;
/** Faces for the seeded categories (the migration seeds no bot_icon); same mapping the web used before this endpoint. */
const SEED_BOTS: Record<string, string> = { review: "reviewer", testing: "tester", docs: "writer", security: "knight", refactoring: "coder", devops: "releaser" };
const DEFAULT_BOT = "default";

interface Row { slug: string; label: string; bot_icon: string | null; sort: number; hidden_at: string | null }
const botOf = (r: Row): string => r.bot_icon ?? SEED_BOTS[r.slug] ?? DEFAULT_BOT;
const rows = (db: Database, all: boolean): Row[] =>
  db.query(`SELECT * FROM categories ${all ? "" : "WHERE hidden_at IS NULL"} ORDER BY sort, slug`).all() as Row[];

/** Public list, in display order. */
export const listCategories = (db: Database) => rows(db, false).map((r) => ({ slug: r.slug, label: r.label, botIcon: botOf(r) }));

export async function handleCategories(req: Request, d: StaffDeps): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  const m = /^\/v1\/admin\/categories(?:\/([^/]+))?$/.exec(path);
  if (!m) return null;
  const slug = m[1];
  if ((slug ? "PUT" : "GET") !== req.method) return fail(405, "method_not_allowed", "Method not allowed");
  const p = requireStaff(req, d, "admin");
  if (p instanceof Response) return p;
  if (!slug) return Response.json({ items: rows(d.db, true).map((r) => ({ slug: r.slug, label: r.label, botIcon: botOf(r), sort: r.sort, hidden: r.hidden_at !== null })) });

  if (!SLUG.test(slug)) return fail(400, "bad_field", "slug: 1-40 lowercase letters, digits or inner dashes", { field: "slug" });
  const b = await readBody(req);
  if (b instanceof Response) return b;
  const label = typeof b.label === "string" ? b.label.trim() : "";
  if (!label || label.length > LABEL_MAX) return fail(400, "bad_field", `label: 1-${LABEL_MAX} characters`, { field: "label" });
  if (b.botIcon !== undefined && !(BOT_ICON_IDS as readonly unknown[]).includes(b.botIcon)) return fail(400, "bad_field", "botIcon must be a bot id", { field: "botIcon" });
  if (b.sort !== undefined && !Number.isInteger(b.sort)) return fail(400, "bad_field", "sort must be an integer", { field: "sort" });
  d.db.transaction(() => {
    d.db.query(
      `INSERT INTO categories (slug, label, bot_icon, sort, hidden_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (slug) DO UPDATE SET label = excluded.label, bot_icon = COALESCE(excluded.bot_icon, bot_icon),
         sort = COALESCE(?, sort), hidden_at = CASE WHEN ? IS NULL THEN hidden_at ELSE excluded.hidden_at END`,
    ).run(slug, label, (b.botIcon as string | undefined) ?? null, (b.sort as number | undefined) ?? 0, b.hidden ? nowIso() : null,
      (b.sort as number | undefined) ?? null, b.hidden === undefined ? null : 1);
    logModeration(d.db, { actorId: p.user.id, action: "category.save", targetKind: "category", targetId: 0, reason: slug });
  })();
  return new Response(null, { status: 204 });
}
