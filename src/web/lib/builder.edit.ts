/** Edit mode: a published bot back into the builder form, what changed, and the next version number. */
import type { AgentDetail } from "../../contract/contract.types.ts";
import { parseAgentMd } from "../../publish/agent.parse.ts";
import { agentMdOf, descriptionOf, emptyForm, splitDescription, tagList, type BotForm } from "./builder.form.ts";

export type Bump = "patch" | "minor" | "major";
export const BUMPS: Bump[] = ["patch", "minor", "major"];
export const BUMP_HINT: Record<Bump, string> = { patch: "Fixes and wording", minor: "New behaviour or tools", major: "Changes what it does" };

/** Form for a published bot: listing fields from the detail, job / prompt / tools from its latest agent.md. */
export function formFromAgent(a: AgentDetail, md: string): BotForm {
  const p = parseAgentMd(md);
  const desc = typeof p.fm.description === "string" ? p.fm.description : a.summary;
  const tools = Array.isArray(p.fm.tools) ? p.fm.tools : typeof p.fm.tools === "string" ? p.fm.tools.split(",").map((t) => t.trim()).filter(Boolean) : a.requires.tools;
  return {
    ...emptyForm(), title: a.title, slug: a.id.split("/")[1]!, slugEdited: true, icon: a.icon, category: a.category, tags: a.tags.join(", "),
    ...splitDescription(desc), prompt: p.body.replace(/\n$/, ""), tools: tools.map((name) => ({ name, reason: "" })), license: a.license,
  };
}

/** Next version after `v` (any prerelease suffix is dropped first). */
export function bumpVersion(v: string, b: Bump): string {
  const [maj = 0, min = 0, pat = 0] = v.split("-")[0]!.split(".").map(Number);
  return b === "major" ? `${maj + 1}.0.0` : b === "minor" ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
}

/** PATCH body for the listing fields, from the current form. */
export const listingOf = (f: BotForm) => ({
  title: f.title || f.slug, summary: descriptionOf(f).slice(0, 280), category: f.category, tags: tagList(f.tags), license: f.license,
  iconKind: f.icon.kind, iconRef: f.icon.kind === "png" ? f.icon.sha256 : `${f.icon.name}:${f.icon.color}`,
});

/** Which saves an edit needs: the listing (PATCH) and/or a new version (agent.md changed). */
export function changesOf(before: BotForm, after: BotForm): { listing: boolean; version: boolean } {
  return { listing: JSON.stringify(listingOf(before)) !== JSON.stringify(listingOf(after)), version: agentMdOf(before) !== agentMdOf(after) };
}
