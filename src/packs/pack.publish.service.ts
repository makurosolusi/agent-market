/** Pack publish pipeline: member rules -> scan -> sign -> store. No HTTP here. */
import type { Database } from "bun:sqlite";
import { agentId, KEBAB, SEMVER, SHA256_HEX } from "../contract/contract.check.ts";
import { canonicalPackBytes, PACK_MEMBERS_MAX, type PackManifest, type PackMember, type RosterEntry } from "../contract/contract.pack.ts";
import { createPack, getAgent, getPack, getVersion, insertPackVersion, logModeration, packVersionNames, updatePackListing, type PackRow, type PackVersionRow } from "../db/index.ts";
import { semverGreater } from "../publish/agent.lint.ts";
import { scanAgent } from "../publish/agent.scan.ts";
import type { PublishError } from "../publish/publish.service.ts";
import type { Signer } from "../signing/key.store.ts";

export interface PackPublishInput {
  authorId: number;
  authorHandle: string;
  slug: string;
  name: string;
  purpose: string;
  rules: string;
  version: string;
  changelog: string;
  /** Required on the first version; later it only updates the listing when given. */
  category?: string;
  tags?: string[];
  /** `sha256` is optional: when given it must equal the server's row (a stale client is told). */
  members: { id: string; version: string; sha256?: string }[];
  /** The full team (already shape-checked); every packaged seat must be one of `members`. Stored per version, not signed. */
  roster?: RosterEntry[];
}
export type PackOutcome = { ok: true; pack: PackRow; version: PackVersionRow; created: boolean; warnings: string[] } | { ok: false; error: PublishError };

const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
const err = (status: number, code: string, message: string, field?: string): PackOutcome => ({ ok: false, error: { status, code, message, field } });

/** Resolves every member to the server's own version row, or the first refusal. */
function resolveMembers(db: Database, input: PackPublishInput): PackMember[] | PackOutcome {
  if (input.members.length < 1 || input.members.length > PACK_MEMBERS_MAX) return err(400, "bad_members", `a pack needs 1 to ${PACK_MEMBERS_MAX} members`, "members");
  const seen = new Set<string>();
  const out: PackMember[] = [];
  for (const [i, m] of input.members.entries()) {
    const field = `members[${i}]`;
    let id: string;
    try { id = agentId(m.id, `${field}.id`); } catch { return err(400, "bad_member", `${field}.id must be "author/slug"`, field); }
    if (!SEMVER.test(m.version)) return err(400, "bad_member", `${field}.version must be semver`, field);
    if (seen.has(id)) return err(400, "duplicate_member", `${id} is listed twice`, field);
    seen.add(id);
    const [handle, slug] = id.split("/") as [string, string];
    const a = getAgent(db, handle, slug);
    if (!a || a.status !== "listed" || a.deletedAt) return err(400, "member_unavailable", `${id} is not a listed bot`, field);
    if (a.archivedAt) return err(400, "member_archived", `${id} is archived and cannot join a new pack version`, field);
    const v = getVersion(db, a.id, m.version);
    if (!v) return err(400, "member_unavailable", `${id}@${m.version} is not a published version`, field);
    if (v.yankedAt) return err(400, "member_yanked", `${id}@${m.version} is yanked`, field);
    if (m.sha256 !== undefined && (!SHA256_HEX.test(m.sha256) || m.sha256 !== v.sha256)) return err(400, "sha256_mismatch", `${id}@${m.version} has a different sha256 on the market`, field);
    out.push({ id, version: v.version, sha256: v.sha256 });
  }
  return out;
}

/** The first roster seat that names a packaged bot outside `members` (or at another version, or twice), as a 400; null when the roster is consistent. */
function checkRoster(roster: RosterEntry[], members: PackMember[]): PackOutcome | null {
  const pinned = new Map(members.map((m) => [m.id, m.version]));
  const seen = new Set<string>();
  for (const [i, e] of roster.entries()) {
    if (e.source !== "packaged") continue;
    const field = `roster[${i}].listingId`;
    const id = e.listingId!;
    if (!pinned.has(id)) return err(400, "roster_mismatch", `roster[${i}] (${e.name}) points at ${id}, which is not in members`, field);
    if (e.version !== undefined && e.version !== pinned.get(id)) return err(400, "roster_mismatch", `roster[${i}] (${e.name}) says ${id}@${e.version} but members pins ${pinned.get(id)}`, `roster[${i}].version`);
    if (seen.has(id)) return err(400, "roster_mismatch", `${id} appears twice in the roster`, field);
    seen.add(id);
  }
  return null;
}

/** Validates, signs and stores a new immutable pack version (creating the pack on the first one). Throws only on infrastructure errors. */
export async function publishPack(db: Database, signer: Signer, input: PackPublishInput, now = new Date()): Promise<PackOutcome> {
  if (!KEBAB.test(input.slug)) return err(400, "bad_field", "slug must be kebab-case", "slug");
  if (!SEMVER.test(input.version)) return err(400, "bad_version", "version must be semver, e.g. 1.0.0", "version");
  const existing = getPack(db, input.authorHandle, input.slug);
  if (existing?.status === "removed") return err(409, "removed", `pack ${input.slug} was removed; the slug stays reserved`, "slug");
  if (!existing && !input.category) return err(400, "bad_field", "category is required for a new pack", "category");

  const members = resolveMembers(db, input);
  if (!Array.isArray(members)) return members;
  const badRoster = input.roster && checkRoster(input.roster, members);
  if (badRoster) return badRoster;

  // The purpose and rules become part of a manager's prompt, so they get the bot scan.
  const scan = scanAgent(`${input.purpose}\n${input.rules}`);
  const hit = scan.findings.find((f) => f.severity === "block");
  if (hit) return { ok: false, error: { status: 400, code: "scan_blocked", message: `${hit.rule}: ${hit.message}`, findings: scan.findings } };

  const warnings = scan.verdict === "warn" ? scan.findings.map((f) => `${f.rule}: ${f.message}`) : [];
  const id = `${input.authorHandle.toLowerCase()}/${input.slug}`;
  const createdAt = iso(now);
  const manifest: PackManifest = { id, version: input.version, division: { name: input.name, purpose: input.purpose, rules: input.rules }, members, createdAt, keyId: signer.keyId };
  const signature = await signer.signBytes(canonicalPackBytes(manifest));

  // Check and insert run with no await between them, so two racing publishes cannot both pass.
  return db.transaction((): PackOutcome => {
    // Re-read inside the transaction: a racing first publish of this slug may have created the pack since `existing` was read.
    const current = existing ?? getPack(db, input.authorHandle, input.slug);
    if (current?.status === "removed") return err(409, "removed", `pack ${input.slug} was removed; the slug stays reserved`, "slug");
    const known = current ? packVersionNames(db, current.id) : [];
    if (known.includes(input.version)) return err(409, "version_exists", `version ${input.version} already exists; versions are immutable`, "version");
    const newer = known.find((v) => !semverGreater(input.version, v));
    if (newer) return err(409, "version_not_higher", `version must be higher than ${newer}`, "version");
    const pack = current ?? createPack(db, { authorId: input.authorId, slug: input.slug, name: input.name, purpose: input.purpose, category: input.category!, tags: input.tags });
    if (current && (input.category || input.tags)) updatePackListing(db, pack.id, { category: input.category, tags: input.tags });
    const version = insertPackVersion(db, { packId: pack.id, version: input.version, name: input.name, purpose: input.purpose, rules: input.rules, changelog: input.changelog, members, roster: input.roster?.length ? input.roster : undefined, signature, keyId: signer.keyId, createdAt });
    if (scan.verdict === "warn") logModeration(db, { actorId: input.authorId, action: "publish.flagged", targetKind: "pack", targetId: pack.id, reason: "scan-warn" });
    return { ok: true, pack: getPack(db, input.authorHandle, input.slug)!, version, created: !current, warnings };
  })();
}
