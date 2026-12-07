import { ICON_COLORS, type BundleFile, type BotIconId, type IconColor, type AgentDetail, type AgentIcon, type AgentRequires, type AgentSummary, type VersionEntry } from "../contract/contract.types.ts";
import { isCodePath, type Agent, type StoredVersion, type VersionMeta } from "../db/index.ts";
import { BOT_REF_PREFIX, botRef } from "../icons/icon.curated.ts";

const DEFAULT_ICON: AgentIcon = { kind: "curated", name: "bot", color: "slate" };

/** icon_ref is "<lucide-id>:<color>" for curated icons, "bot:<bot-id>:<color>" for bot icons (stored as curated) and the sha256 for png; anything unreadable falls back to the default. */
export function iconOf(a: Pick<Agent, "iconKind" | "iconRef">): AgentIcon {
  if (a.iconKind === "png") return /^[0-9a-f]{64}$/.test(a.iconRef) ? { kind: "png", sha256: a.iconRef } : DEFAULT_ICON;
  if (a.iconRef.startsWith(BOT_REF_PREFIX)) {
    const [name, color] = a.iconRef.slice(BOT_REF_PREFIX.length).split(":");
    return botRef(name, color) ? { kind: "bot", name: name as BotIconId, color: color as IconColor } : DEFAULT_ICON;
  }
  const [name, color] = a.iconRef.split(":");
  return name && ICON_COLORS.includes(color as never) ? { kind: "curated", name, color: color as (typeof ICON_COLORS)[number] } : DEFAULT_ICON;
}

/** Contract ids are lowercase; users.handle is case-insensitive. */
export const agentIdOf = (a: Pick<Agent, "authorHandle" | "slug">): string => `${a.authorHandle.toLowerCase()}/${a.slug}`;

/** Maps a listed agent to a contract card. Callers guarantee latestVersion is set (listed agents always have one). */
export function toSummary(a: Agent): AgentSummary {
  return {
    id: agentIdOf(a),
    author: { handle: a.authorHandle.toLowerCase(), verified: a.authorVerified },
    title: a.title, summary: a.summary, category: a.category, type: "worker", tags: a.tags, icon: iconOf(a),
    license: a.license, latestVersion: a.latestVersion!, tools: a.latestTools, downloads: a.downloadsTotal,
    rating: { average: a.ratingCount > 0 ? a.ratingAvg : null, count: a.ratingCount },
    createdAt: a.createdAt, updatedAt: a.updatedAt,
  };
}

/** `files` appears only when the version has some, so single-file versions keep their exact shape. */
export const toVersionEntry = (v: VersionMeta, files: BundleFile[] = []): VersionEntry => ({
  version: v.version, sha256: v.sha256, size: v.size, tools: v.tools, changelog: v.changelog, ...(files.length ? { files } : {}), createdAt: v.createdAt,
  yanked: v.yankedAt ? { at: v.yankedAt, reason: v.yankReason ?? "" } : null,
});

/** `requires` is stored as author-supplied JSON; fill the mandatory fields so the shape always validates. */
export function requiresOf(v: Pick<StoredVersion, "requires" | "tools"> | null): AgentRequires {
  const r = (v?.requires ?? {}) as Partial<AgentRequires>;
  return {
    tools: v?.tools ?? [],
    mcpServers: Array.isArray(r.mcpServers) ? r.mcpServers : [],
    models: Array.isArray(r.models) ? r.models : [],
    ...(typeof r.claudeCode === "string" ? { claudeCode: r.claudeCode } : {}),
  };
}

/** Card with the "contains code" flag; set only when true so cards of single-file bots keep their shape. */
export const withHasCode = (s: AgentSummary, hasCode: boolean): AgentSummary => (hasCode ? { ...s, hasCode: true } : s);

export function toDetail(a: Agent, latest: StoredVersion | null, versions: VersionEntry[], versionsCursor: string | null, latestFiles: BundleFile[] = []): AgentDetail {
  return {
    ...toSummary(a),
    ...(latestFiles.some((f) => isCodePath(f.path, f.mode)) ? { hasCode: true } : {}),
    ...(latestFiles.length ? { files: latestFiles } : {}),
    ...(a.homepage ? { homepage: a.homepage } : {}),
    ...(a.repository ? { repository: a.repository } : {}),
    requires: requiresOf(latest),
    versions,
    versionsCursor,
    ...(a.archivedAt ? { archivedAt: a.archivedAt } : {}),
  };
}
