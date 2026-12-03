import type { MyPack } from "@/lib/packs.client.ts";

/** Status filter tabs of My divisions, in order (same idea as My bots). */
export const PACK_FILTERS = ["All", "Published", "Unlisted", "Withdrawn"] as const;
export type PackFilter = (typeof PACK_FILTERS)[number];
export const PACK_SORTS = [["updated", "Recently updated"], ["downloads", "Most downloads"], ["name", "Name"]] as const;
export type PackSortKey = (typeof PACK_SORTS)[number][0];

/** Filter tab a pack belongs to: a pack with a withdrawn member is "Withdrawn" whatever its listing. */
export const packFilterOf = (p: MyPack): Exclude<PackFilter, "All"> => (p.status === "withdrawn" ? "Withdrawn" : p.status === "unlisted" ? "Unlisted" : "Published");

/** Chip text: an admin's unlisting is named, so the author knows why List is off. */
export const packChipLabel = (p: MyPack): string => (p.status === "unlisted" && p.statusBy === "admin" ? "Unlisted by admin" : packFilterOf(p));

/** Why the List button is off for this pack, or null. */
export const listBlocked = (p: MyPack): string | null =>
  p.status === "unlisted" && p.statusBy === "admin" ? "An admin unlisted this division, so only an admin can list it again." : null;

/** How many packs each filter tab would show. */
export function packCounts(packs: MyPack[]): Record<PackFilter, number> {
  const n: Record<PackFilter, number> = { All: packs.length, Published: 0, Unlisted: 0, Withdrawn: 0 };
  for (const p of packs) n[packFilterOf(p)]++;
  return n;
}

/** Packs matching the filter and the search text (name or id), in the chosen order. */
export function shownPacks(packs: MyPack[], filter: PackFilter, q: string, sort: PackSortKey): MyPack[] {
  const needle = q.trim().toLowerCase();
  const by: Record<PackSortKey, (a: MyPack, b: MyPack) => number> = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt), downloads: (a, b) => b.downloads - a.downloads, name: (a, b) => a.name.localeCompare(b.name),
  };
  return packs.filter((p) => (filter === "All" || packFilterOf(p) === filter) && (!needle || `${p.name} ${p.id}`.toLowerCase().includes(needle))).sort(by[sort]);
}
