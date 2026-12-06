import type { Database } from "bun:sqlite";
import type { PackMember, RosterEntry } from "../contract/contract.pack.ts";
import { dayOf, nowIso } from "./db.open.ts";
import { clampLimit, decodeCursor, toPage, type Page } from "./db.page.ts";

export type PackStatus = "listed" | "unlisted" | "removed";
export type PackSort = "downloads" | "updated";

export interface PackRow {
  id: number;
  authorId: number;
  /** Lower-case, as in the contract id "author/slug". */
  authorHandle: string;
  authorVerified: boolean;
  slug: string;
  name: string;
  purpose: string;
  category: string;
  tags: string[];
  status: PackStatus;
  latestVersion: string | null;
  downloads: number;
  createdAt: string;
  updatedAt: string;
  /** Members of the latest version. */
  members: number;
  /** True when a member of the latest version is yanked, deleted or gone. */
  withdrawn: boolean;
  /** Union of the members' tools (latest version). */
  tools: string[];
}

export interface PackVersionRow {
  id: number;
  packId: number;
  version: string;
  name: string;
  purpose: string;
  rules: string;
  changelog: string;
  signature: string;
  keyId: string;
  createdAt: string;
  members: PackMember[];
  /** The full team; undefined for versions published without one. */
  roster?: RosterEntry[];
}

export interface MemberRow {
  id: string;
  version: string;
  title: string;
  author: string;
  iconKind: "curated" | "png";
  iconRef: string;
  tools: string[];
  ratingAvg: number;
  ratingCount: number;
  status: "ok" | "archived" | "withdrawn";
}

export interface NewPackVersion {
  packId: number;
  version: string;
  name: string;
  purpose: string;
  rules: string;
  changelog: string;
  members: PackMember[];
  roster?: RosterEntry[];
  signature: string;
  keyId: string;
  createdAt: string;
}

// A pack member resolved to the live agent version; member_id is "author/slug" (handles compare NOCASE).
const MEMBER_JOIN = `FROM pack_members m
  LEFT JOIN users u ON u.handle = substr(m.member_id, 1, instr(m.member_id, '/') - 1)
  LEFT JOIN agents a ON a.author_id = u.id AND a.slug = substr(m.member_id, instr(m.member_id, '/') + 1)
  LEFT JOIN agent_versions av ON av.agent_id = a.id AND av.version = m.version
  LEFT JOIN agent_lifecycle l ON l.agent_id = a.id`;
const GONE = "(a.id IS NULL OR a.status = 'removed' OR l.deleted_at IS NOT NULL OR av.id IS NULL OR av.yanked_at IS NOT NULL)";

const SELECT = `SELECT p.*, u.handle AS author_handle, u.verified_at, pv.id AS version_id,
  (SELECT count(*) FROM pack_roster r WHERE r.pack_version_id = pv.id)
    + (SELECT count(*) FROM pack_members m WHERE m.pack_version_id = pv.id AND NOT EXISTS
        (SELECT 1 FROM pack_roster r WHERE r.pack_version_id = pv.id AND r.source = 'packaged' AND r.listing_id = m.member_id)) AS member_count,
  EXISTS (SELECT 1 ${MEMBER_JOIN} WHERE m.pack_version_id = pv.id AND ${GONE}) AS withdrawn
  FROM packs p JOIN users u ON u.id = p.author_id LEFT JOIN pack_versions pv ON pv.pack_id = p.id AND pv.version = p.latest_version`;

// rows come straight from SELECT; shape is fixed by the schema
const toRow = (r: any, tools: string[] = []): PackRow => ({
  id: r.id, authorId: r.author_id, authorHandle: String(r.author_handle).toLowerCase(), authorVerified: r.verified_at != null, slug: r.slug,
  name: r.name, purpose: r.purpose, category: r.category, tags: JSON.parse(r.tags), status: r.status, latestVersion: r.latest_version,
  downloads: r.downloads_total, createdAt: r.created_at, updatedAt: r.updated_at, members: r.member_count, withdrawn: r.withdrawn === 1, tools,
});

/** Tools of every member's pinned version, unioned per pack version; one query for a whole page. */
function toolsByVersion(db: Database, versionIds: number[]): Map<number, string[]> {
  const out = new Map<number, Set<string>>();
  if (!versionIds.length) return new Map();
  const rows = db.query(`SELECT m.pack_version_id AS vid, av.tools ${MEMBER_JOIN} WHERE av.id IS NOT NULL AND m.pack_version_id IN (${versionIds.map(() => "?").join(",")})`).all(...versionIds) as { vid: number; tools: string }[];
  for (const r of rows) {
    const set = out.get(r.vid) ?? new Set<string>();
    for (const t of JSON.parse(r.tools) as string[]) set.add(t);
    out.set(r.vid, set);
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}

const hydrate = (db: Database, rows: any[]): PackRow[] => {
  const tools = toolsByVersion(db, rows.map((r) => r.version_id).filter((x) => x != null));
  return rows.map((r) => toRow(r, tools.get(r.version_id) ?? []));
};

export function getPack(db: Database, handle: string, slug: string): PackRow | null {
  const r = db.query(`${SELECT} WHERE u.handle = ? AND p.slug = ?`).get(handle, slug);
  return r ? hydrate(db, [r])[0]! : null;
}

export function getPackById(db: Database, id: number): PackRow | null {
  const r = db.query(`${SELECT} WHERE p.id = ?`).get(id);
  return r ? hydrate(db, [r])[0]! : null;
}

/** Creates a listed pack shell; its first version is inserted right after in the same transaction. */
export function createPack(db: Database, p: { authorId: number; slug: string; name: string; purpose: string; category: string; tags?: string[] }): PackRow {
  const now = nowIso();
  const res = db.query("INSERT INTO packs (author_id, slug, name, purpose, category, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(p.authorId, p.slug, p.name, p.purpose, p.category, JSON.stringify(p.tags ?? []), now, now);
  return getPackById(db, Number(res.lastInsertRowid))!;
}

export function setPackStatus(db: Database, id: number, status: PackStatus): void {
  db.query("UPDATE packs SET status = ?, updated_at = ? WHERE id = ?").run(status, nowIso(), id);
}

export function updatePackListing(db: Database, id: number, p: { category?: string; tags?: string[] }): void {
  db.query("UPDATE packs SET category = COALESCE(?, category), tags = COALESCE(?, tags), updated_at = ? WHERE id = ?")
    .run(p.category ?? null, p.tags ? JSON.stringify(p.tags) : null, nowIso(), id);
}

export interface PackListOptions { q?: string; category?: string; /** Only packs whose latest version includes this bot ("author/slug"). */ member?: string; sort?: PackSort; cursor?: string | null; limit?: number }

const SORT_COLUMN: Record<PackSort, string> = { downloads: "p.downloads_total", updated: "p.updated_at" };
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Public list: listed packs with no withdrawn member, keyset-paginated (limit capped like agents). */
export function listPacks(db: Database, o: PackListOptions = {}): Page<PackRow> {
  const limit = clampLimit(o.limit);
  const col = SORT_COLUMN[o.sort ?? "downloads"];
  const where = ["p.status = 'listed'", "p.latest_version IS NOT NULL", "NOT withdrawn"];
  const args: (string | number)[] = [];
  // ponytail: LIKE scan over name/purpose; move to an FTS5 table like agents_fts when packs pass a few thousand rows.
  if (o.q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.purpose LIKE ? ESCAPE '\\')"); args.push(`%${likeEscape(o.q)}%`, `%${likeEscape(o.q)}%`); }
  if (o.category) { where.push("p.category = ?"); args.push(o.category); }
  if (o.member) { where.push("EXISTS (SELECT 1 FROM pack_versions pv JOIN pack_members pm ON pm.pack_version_id = pv.id WHERE pv.pack_id = p.id AND pv.version = p.latest_version AND pm.member_id = ?)"); args.push(o.member); }
  const c = decodeCursor(o.cursor, 2);
  if (c) { where.push(`(${col} < ? OR (${col} = ? AND p.id < ?))`); args.push(c[0]!, c[0]!, c[1]!); }
  const rows = db.query(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY ${col} DESC, p.id DESC LIMIT ?`).all(...args, limit + 1);
  return toPage(hydrate(db, rows), limit, (p) => [o.sort === "updated" ? p.updatedAt : p.downloads, p.id]);
}

/** The author's own packs in every status except removed; newest change first, capped. */
export function myPacks(db: Database, authorId: number, limit = 50): PackRow[] {
  return hydrate(db, db.query(`${SELECT} WHERE p.author_id = ? AND p.status != 'removed' ORDER BY p.updated_at DESC, p.id DESC LIMIT ?`).all(authorId, limit));
}

const membersOf = (db: Database, versionId: number): PackMember[] =>
  db.query("SELECT member_id AS id, version, sha256 FROM pack_members WHERE pack_version_id = ? ORDER BY position").all(versionId) as PackMember[];

/** The stored team of a version, in order; undefined when it was published without one. */
export function rosterOf(db: Database, versionId: number): RosterEntry[] | undefined {
  const rows = db.query("SELECT name, source, listing_id, version, role FROM pack_roster WHERE pack_version_id = ? ORDER BY position").all(versionId) as any[];
  return rows.length ? rows.map((r) => ({ name: r.name, source: r.source, ...(r.listing_id ? { listingId: r.listing_id } : {}), ...(r.version ? { version: r.version } : {}), ...(r.role ? { role: r.role } : {}) })) : undefined;
}

// rows come straight from SELECT; shape is fixed by the schema
const toVersion = (db: Database, r: any): PackVersionRow => ({
  id: r.id, packId: r.pack_id, version: r.version, name: r.name, purpose: r.purpose, rules: r.rules, changelog: r.changelog,
  signature: r.signature, keyId: r.key_id, createdAt: r.created_at, members: membersOf(db, r.id), roster: rosterOf(db, r.id),
});

export function getPackVersion(db: Database, packId: number, version: string): PackVersionRow | null {
  const r = db.query("SELECT * FROM pack_versions WHERE pack_id = ? AND version = ?").get(packId, version);
  return r ? toVersion(db, r) : null;
}

/** Newest first, no members; at most `limit` (detail shows 20). */
export function listPackVersions(db: Database, packId: number, limit = 20): { version: string; createdAt: string; changelog: string }[] {
  return db.query("SELECT version, created_at AS createdAt, changelog FROM pack_versions WHERE pack_id = ? ORDER BY id DESC LIMIT ?").all(packId, limit) as { version: string; createdAt: string; changelog: string }[];
}

export const packVersionNames = (db: Database, packId: number): string[] =>
  (db.query("SELECT version FROM pack_versions WHERE pack_id = ?").all(packId) as { version: string }[]).map((r) => r.version);

/** Inserts an immutable version with its members, makes it latest and freezes the author's handle, all in one transaction. Throws on a duplicate version. */
export function insertPackVersion(db: Database, v: NewPackVersion): PackVersionRow {
  return db.transaction((): PackVersionRow => {
    const res = db.query("INSERT INTO pack_versions (pack_id, version, name, purpose, rules, changelog, signature, key_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(v.packId, v.version, v.name, v.purpose, v.rules, v.changelog, v.signature, v.keyId, v.createdAt);
    const id = Number(res.lastInsertRowid);
    const ins = db.query("INSERT INTO pack_members (pack_version_id, position, member_id, version, sha256) VALUES (?, ?, ?, ?, ?)");
    v.members.forEach((m, i) => ins.run(id, i, m.id, m.version, m.sha256));
    const insRoster = db.query("INSERT INTO pack_roster (pack_version_id, position, name, source, listing_id, version, role) VALUES (?, ?, ?, ?, ?, ?, ?)");
    v.roster?.forEach((e, i) => insRoster.run(id, i, e.name, e.source, e.listingId ?? null, e.version ?? null, e.role ?? null));
    db.query("UPDATE packs SET latest_version = ?, name = ?, purpose = ?, updated_at = ? WHERE id = ?").run(v.version, v.name, v.purpose, v.createdAt, v.packId);
    // the handle is part of the public author/slug id, so it freezes at the first published version (agents do the same)
    db.query("UPDATE users SET handle_locked_at = COALESCE(handle_locked_at, ?) WHERE id = (SELECT author_id FROM packs WHERE id = ?)").run(v.createdAt, v.packId);
    return toVersion(db, db.query("SELECT * FROM pack_versions WHERE id = ?").get(id));
  })();
}

const sha256Hex = (s: string): string => new Bun.CryptoHasher("sha256").update(s).digest("hex");

/** Counts one manifest fetch; the same install id counts once per pack+version+day (hash only, no IP). Returns true when new. */
export function recordPackDownload(db: Database, p: { packId: number; version: string; installId?: string | null; day?: string }): boolean {
  if (!p.installId) return false;
  return db.transaction(() => {
    const isNew = db.query("INSERT OR IGNORE INTO pack_download_seen (day, pack_id, version, install_hash) VALUES (?, ?, ?, ?)").run(p.day ?? dayOf(), p.packId, p.version, sha256Hex(p.installId!)).changes === 1;
    if (isNew) db.query("UPDATE packs SET downloads_total = downloads_total + 1 WHERE id = ?").run(p.packId);
    return isNew;
  })();
}

/** The roster as the market shows it: ok, archived (still hireable) or withdrawn (yanked, deleted or gone). */
export function memberViews(db: Database, versionId: number): MemberRow[] {
  const rows = db.query(
    `SELECT m.member_id, m.version, a.id AS agent_id, a.title, a.icon_kind, a.icon_ref, a.rating_avg, a.rating_count, u.handle, l.archived_at, av.tools, ${GONE} AS gone
     ${MEMBER_JOIN} WHERE m.pack_version_id = ? ORDER BY m.position`,
  ).all(versionId) as any[];
  return rows.map((r) => ({
    id: r.member_id, version: r.version, title: r.title ?? r.member_id, author: String(r.handle ?? r.member_id.split("/")[0]).toLowerCase(),
    iconKind: r.icon_kind ?? "curated", iconRef: r.icon_ref ?? "", tools: r.tools ? JSON.parse(r.tools) : [],
    ratingAvg: r.rating_avg ?? 0, ratingCount: r.rating_count ?? 0,
    status: r.gone ? "withdrawn" : r.archived_at ? "archived" : "ok",
  }));
}
