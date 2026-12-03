import type { Database } from "bun:sqlite";
import { nextSeq, nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";

export type AgentStatus = "draft" | "review" | "listed" | "unlisted" | "removed";
export type AgentSort = "downloads" | "updated" | "rating";

export interface Agent {
  id: number;
  authorId: number;
  authorHandle: string;
  authorVerified: boolean;
  slug: string;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  iconKind: "curated" | "png";
  iconRef: string;
  license: string;
  homepage: string | null;
  repository: string | null;
  status: AgentStatus;
  latestVersion: string | null;
  /** Tools of the latest version (empty until one is published). */
  latestTools: string[];
  downloadsTotal: number;
  ratingAvg: number;
  ratingCount: number;
  createdAt: string;
  updatedAt: string;
  /** Set while archived: hidden from browse and search, installs keep working. */
  archivedAt: string | null;
  /** Set by a soft delete (status is then "removed"). */
  deletedAt: string | null;
}

export interface NewAgent {
  authorId: number;
  slug: string;
  title: string;
  summary: string;
  category: string;
  tags?: string[];
  iconKind?: "curated" | "png";
  iconRef?: string;
  license: string;
  homepage?: string | null;
  repository?: string | null;
}

export type ListingPatch = Partial<Omit<NewAgent, "authorId" | "slug">>;

const SELECT = `SELECT a.*, l.archived_at, l.deleted_at, u.handle AS author_handle, u.verified_at AS author_verified_at,
  (SELECT v.tools FROM agent_versions v WHERE v.agent_id = a.id AND v.version = a.latest_version) AS latest_tools
  FROM agents a JOIN users u ON u.id = a.author_id LEFT JOIN agent_lifecycle l ON l.agent_id = a.id`;

// rows come straight from SELECT; shape is fixed by the schema
const toAgent = (r: any): Agent => ({
  id: r.id, authorId: r.author_id, authorHandle: r.author_handle, authorVerified: r.author_verified_at != null,
  slug: r.slug, title: r.title, summary: r.summary, category: r.category, tags: JSON.parse(r.tags),
  iconKind: r.icon_kind, iconRef: r.icon_ref, license: r.license, homepage: r.homepage, repository: r.repository,
  status: r.status, latestVersion: r.latest_version, latestTools: r.latest_tools ? JSON.parse(r.latest_tools) : [],
  downloadsTotal: r.downloads_total, ratingAvg: r.rating_avg, ratingCount: r.rating_count,
  createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at, deletedAt: r.deleted_at,
});

export const getAgentById = (db: Database, id: number): Agent | null => {
  const r = db.query(`${SELECT} WHERE a.id = ?`).get(id);
  return r ? toAgent(r) : null;
};

export const getAgent = (db: Database, handle: string, slug: string): Agent | null => {
  const r = db.query(`${SELECT} WHERE u.handle = ? AND a.slug = ?`).get(handle, slug);
  return r ? toAgent(r) : null;
};

/** Keep agents_fts in step with the listing: only `listed`, non-archived agents are searchable. */
function reindex(db: Database, id: number): void {
  db.query("DELETE FROM agents_fts WHERE rowid = ?").run(id);
  db.query(
    `INSERT INTO agents_fts (rowid, title, summary, category, tags, handle)
     SELECT a.id, a.title, a.summary, a.category, (SELECT group_concat(value, ' ') FROM json_each(a.tags)), u.handle
     FROM agents a JOIN users u ON u.id = a.author_id WHERE a.id = ? AND a.status = 'listed' AND NOT EXISTS (SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = a.id AND l.archived_at IS NOT NULL)`,
  ).run(id);
}

/** Record a listing change: bump updated_at + change counter (feeds /v1/index) and refresh search. */
export function touchAgent(db: Database, id: number): void {
  db.query("UPDATE agents SET updated_at = ?, change_seq = ? WHERE id = ?").run(nowIso(), nextSeq(db), id);
  reindex(db, id);
}

/** Create a draft listing. Throws on duplicate (author, slug). */
export function createAgent(db: Database, a: NewAgent): Agent {
  const now = nowIso();
  const res = db.query(
    `INSERT INTO agents (author_id, slug, title, summary, category, tags, icon_kind, icon_ref, license, homepage, repository, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(a.authorId, a.slug, a.title, a.summary, a.category, JSON.stringify(a.tags ?? []), a.iconKind ?? "curated", a.iconRef ?? "", a.license, a.homepage ?? null, a.repository ?? null, now, now);
  return getAgentById(db, Number(res.lastInsertRowid))!;
}

const PATCH_COLUMNS: Record<keyof ListingPatch, string> = {
  title: "title", summary: "summary", category: "category", tags: "tags", iconKind: "icon_kind",
  iconRef: "icon_ref", license: "license", homepage: "homepage", repository: "repository",
};

export function updateListing(db: Database, id: number, patch: ListingPatch): void {
  const keys = (Object.keys(patch) as (keyof ListingPatch)[]).filter((k) => k in PATCH_COLUMNS && patch[k] !== undefined);
  if (keys.length) {
    const sets = keys.map((k) => `${PATCH_COLUMNS[k]} = ?`).join(", ");
    const vals = keys.map((k) => (k === "tags" ? JSON.stringify(patch.tags) : patch[k]));
    db.query(`UPDATE agents SET ${sets} WHERE id = ?`).run(...(vals as (string | number | null)[]), id);
  }
  touchAgent(db, id);
}

export function setAgentStatus(db: Database, id: number, status: AgentStatus): void {
  db.query("UPDATE agents SET status = ? WHERE id = ?").run(status, id);
  touchAgent(db, id);
}

export function setLatestVersion(db: Database, id: number, version: string): void {
  db.query("UPDATE agents SET latest_version = ? WHERE id = ?").run(version, id);
  touchAgent(db, id);
}

/** Turn free text into a safe FTS5 prefix query: each word quoted, last-class chars stripped. */
export function ftsQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}]+/gu);
  return words ? words.map((w) => `"${w}"*`).join(" ") : null;
}

const SORT_COLUMN: Record<AgentSort, string> = { downloads: "a.downloads_total", updated: "a.updated_at", rating: "a.rating_avg" };

export interface ListOptions {
  q?: string;
  category?: string;
  tag?: string;
  sort?: AgentSort;
  cursor?: string | null;
  limit?: number;
  /** Restrict to one author's handle (author profile). */
  authorHandle?: string;
}

/** Public listing: listed, non-archived agents only, keyset-paginated, limit capped at 50. */
export function listAgents(db: Database, o: ListOptions = {}): Page<Agent> {
  const limit = clampLimit(o.limit);
  const col = SORT_COLUMN[o.sort ?? "downloads"] ?? SORT_COLUMN.downloads;
  const where = ["a.status = 'listed'", "NOT EXISTS (SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = a.id AND l.archived_at IS NOT NULL)",
    // a bot whose every version is yanked has nothing to hire
    "EXISTS (SELECT 1 FROM agent_versions v WHERE v.agent_id = a.id AND v.yanked_at IS NULL)"];
  const args: (string | number)[] = [];
  const fts = o.q ? ftsQuery(o.q) : null;
  if (fts) { where.push("a.id IN (SELECT rowid FROM agents_fts WHERE agents_fts MATCH ?)"); args.push(fts); }
  if (o.category) { where.push("a.category = ?"); args.push(o.category); }
  if (o.tag) { where.push("EXISTS (SELECT 1 FROM json_each(a.tags) WHERE value = ?)"); args.push(o.tag); }
  if (o.authorHandle) { where.push("u.handle = ?"); args.push(o.authorHandle); }
  const c = decodeCursor(o.cursor, 2);
  if (c) { where.push(`(${col} < ? OR (${col} = ? AND a.id < ?))`); args.push(c[0]!, c[0]!, c[1]!); }
  const rows = db.query(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY ${col} DESC, a.id DESC LIMIT ?`).all(...args, limit + 1);
  const sortKey = (a: Agent): string | number => (o.sort === "updated" ? a.updatedAt : o.sort === "rating" ? a.ratingAvg : a.downloadsTotal);
  return toPage(rows.map(toAgent), limit, (a) => [sortKey(a), a.id]);
}
