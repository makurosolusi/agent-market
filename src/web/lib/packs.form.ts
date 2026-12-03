import { PACK_MEMBERS_MAX, PACK_NAME_MAX, PACK_PURPOSE_MAX, PACK_RULES_MAX } from "../../contract/contract.pack.ts";
import type { PackDetail } from "../../contract/contract.pack.ts";
import type { PublishPackBody } from "./packs.client.ts";

/** A roster entry being built: pinned to `version`, which may be any of `versions` (newest first). `status` and `tools` are known for members loaded from a published pack. */
export interface DraftMember { id: string; title: string; author: string; version: string; versions: string[]; status?: "ok" | "archived" | "withdrawn"; tools?: string[] }
export interface PackForm {
  slug: string; version: string; name: string; purpose: string; rules: string; category: string; tags: string; changelog: string;
  members: DraftMember[];
}
export type PackField = "slug" | "version" | "name" | "purpose" | "rules" | "tags" | "members";
export interface PackFinding { field: PackField; message: string }

export const PACK_TAGS_MAX = 10;
export const PACK_CHANGELOG_MAX = 2000;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;

export const emptyPackForm = (): PackForm => ({ slug: "", version: "1.0.0", name: "", purpose: "", rules: "", category: "", tags: "", changelog: "", members: [] });

/** "Review Team!" -> "review-team". */
export const slugFromName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
/** Comma or space separated tags -> unique lower-case words. */
export const tagList = (s: string): string[] => [...new Set(s.toLowerCase().split(/[\s,]+/).filter(Boolean))];
/** Next patch version ("1.2.3" -> "1.2.4"). */
export const nextPatch = (v: string): string => { const [a = 0, b = 0, c = 0] = v.split("-")[0]!.split(".").map(Number); return `${a}.${b}.${c + 1}`; };

/** The form for a new version of a published pack: its details, the next patch version and its members as the market shows them now. */
export const formFromPack = (d: PackDetail): PackForm => ({
  ...emptyPackForm(), slug: d.id.split("/")[1] ?? "", name: d.name, purpose: d.purpose, rules: d.rules, category: d.category, tags: d.tags.join(", "), version: nextPatch(d.latestVersion),
  members: d.memberList.map((m) => ({ id: m.id, title: m.title, author: m.author, version: m.version, versions: [m.version], status: m.status, tools: m.tools })),
});

/** Puts `c` where `oldId` was (a replacement keeps the member's place); refused when `c` is already in the roster. */
export function replaceMember(members: DraftMember[], oldId: string, c: DraftMember): { members: DraftMember[]; error: string | null } {
  if (members.some((x) => x.id === c.id)) return { members, error: `${c.title} is already in the roster.` };
  return { members: members.map((x) => (x.id === oldId ? c : x)), error: null };
}

/** Moves entry `from` to index `to` (drag and drop); returns a new list. */
export function reorderMember<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = [...list];
  out.splice(to, 0, out.splice(from, 1)[0]!);
  return out;
}

/** Adds `m` to the roster; a duplicate or a 16th member is refused with the reason (roster unchanged). */
export function addMember(members: DraftMember[], m: DraftMember): { members: DraftMember[]; error: string | null } {
  if (members.some((x) => x.id === m.id)) return { members, error: `${m.title} is already in the roster.` };
  if (members.length >= PACK_MEMBERS_MAX) return { members, error: `A division holds at most ${PACK_MEMBERS_MAX} bots.` };
  return { members: [...members, m], error: null };
}

/** Moves roster entry `i` by `by` places (clamped); returns a new list. */
export function moveMember<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Everything that stops a publish, per field. `isNew` also checks the slug. */
export function packFindings(f: PackForm, isNew: boolean): PackFinding[] {
  const out: PackFinding[] = [];
  const add = (field: PackField, message: string) => out.push({ field, message });
  if (isNew && !KEBAB.test(f.slug)) add("slug", "Use lower-case letters, digits and single dashes.");
  if (!SEMVER.test(f.version)) add("version", "Use a version like 1.0.0.");
  if (!f.name.trim()) add("name", "Give the division a name.");
  if (f.name.length > PACK_NAME_MAX) add("name", `At most ${PACK_NAME_MAX} characters.`);
  if (!f.purpose.trim()) add("purpose", "Say in one line what the division does.");
  if (f.purpose.length > PACK_PURPOSE_MAX) add("purpose", `At most ${PACK_PURPOSE_MAX} characters.`);
  if (f.rules.length > PACK_RULES_MAX) add("rules", `At most ${PACK_RULES_MAX} characters.`);
  const tags = tagList(f.tags);
  if (tags.length > PACK_TAGS_MAX) add("tags", `At most ${PACK_TAGS_MAX} tags.`);
  if (tags.some((t) => !KEBAB.test(t) || t.length > 32)) add("tags", "Tags are lower-case words (letters, digits, dashes).");
  if (f.members.length === 0) add("members", "Add at least one bot.");
  if (f.members.length > PACK_MEMBERS_MAX) add("members", `A division holds at most ${PACK_MEMBERS_MAX} bots.`);
  if (new Set(f.members.map((m) => m.id)).size !== f.members.length) add("members", "A bot can appear only once.");
  return out;
}

/** The `POST /v1/packs` body for a valid form. */
export const publishBody = (f: PackForm): PublishPackBody => ({
  slug: f.slug, version: f.version, name: f.name.trim(), purpose: f.purpose.trim(), rules: f.rules.trim(), category: f.category.trim(),
  tags: tagList(f.tags), changelog: f.changelog.trim(), members: f.members.map((m) => ({ id: m.id, version: m.version })),
});
