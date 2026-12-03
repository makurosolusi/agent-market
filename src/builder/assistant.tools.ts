/** Assistant tool handlers: sanitised draft patches (the model's output is never trusted), lint + scan, ask/decline parsing. */
import type { AgentIcon } from "../contract/contract.types.ts";
import { botRef } from "../icons/icon.curated.ts";
import { KNOWN_TOOLS, lintAgent } from "../publish/agent.lint.ts";
import { scanAgent } from "../publish/agent.scan.ts";
import { agentMdOf, emptyForm, hasStatusReport, slugify, STATUS_SECTION, tagList, TAGS_MAX, TITLE_MAX, type BotForm } from "../web/lib/builder.form.ts";
import { CATEGORIES } from "../web/lib/categories.ts";
import { BUMPS, DECLINE_CATEGORIES, type DeclineCategory } from "./assistant.prompt.ts";
import { reportOf } from "./builder.service.ts";

const TEXT_MAX = 1024;
const PROMPT_MAX = 30_000;
const REASON_MAX = 200;
const TAG_MAX = 30;
const QUESTION_MAX = 400;
const CHOICE_MAX = 80;
const CHOICES_MAX = 4;
const CHANGELOG_MAX = 300;
const SUMMARY_MAX = 300;
export const FIELD_KEYS = ["title", "slug", "does", "when", "notFor", "prompt", "tools", "category", "tags", "icon"] as const;
type Raw = Record<string, unknown>;

const str = (v: unknown, max: number): string | null => (typeof v === "string" ? v.trim().slice(0, max) : null);
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

const cleanTools = (v: unknown): BotForm["tools"] | null => {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  return v.flatMap((t) => {
    const name = isObj(t) ? str(t.name, 40) : null;
    if (!name || !(KNOWN_TOOLS as readonly string[]).includes(name) || seen.has(name)) return [];
    seen.add(name);
    return [{ name, reason: str((t as Raw).reason, REASON_MAX) ?? "" }];
  });
};
const cleanIcon = (v: unknown): AgentIcon | null => {
  const ref = isObj(v) ? botRef(v.name, v.color) : null;
  const [name, color] = ref?.split(":") ?? [];
  return name && color ? ({ kind: "bot", name, color } as AgentIcon) : null;
};
const cleanTags = (v: unknown): string | null =>
  Array.isArray(v) ? v.map((t) => str(t, TAG_MAX)).filter(Boolean).slice(0, TAGS_MAX).join(", ") : null;

/** The browser's form, coerced field by field (unknown or malformed values fall back to the empty form). */
export function sanitiseForm(raw: unknown): BotForm {
  const base = emptyForm();
  const r = isObj(raw) ? raw : {};
  const t = (k: keyof BotForm, max: number) => str(r[k], max);
  const category = t("category", 40);
  return {
    ...base,
    title: t("title", TITLE_MAX) ?? "", slug: slugify(t("slug", TITLE_MAX) ?? ""), slugEdited: r.slugEdited === true,
    does: t("does", TEXT_MAX) ?? "", when: t("when", TEXT_MAX) ?? "", notFor: t("notFor", TEXT_MAX) ?? "",
    prompt: typeof r.prompt === "string" ? r.prompt.slice(0, PROMPT_MAX) : base.prompt,
    tools: cleanTools(r.tools) ?? base.tools, icon: cleanIcon(r.icon) ?? base.icon,
    category: category && (CATEGORIES as readonly string[]).includes(category) ? category : base.category,
    tags: tagList(typeof r.tags === "string" ? r.tags.slice(0, 400) : "").join(", "),
    license: str(r.license, 40) || base.license, model: t("model", 60) ?? "", effort: t("effort", 20) ?? "", extraFm: typeof r.extraFm === "string" ? r.extraFm.slice(0, 2000) : "",
  };
}

/** Applies a tool patch to the form: only known fields, each sanitised; in edit mode the slug is locked. Returns the new form and the fields that changed. */
export function applyPatch(form: BotForm, patch: Raw, lockSlug: boolean): { form: BotForm; changed: string[] } {
  const next: BotForm = { ...form };
  const title = str(patch.title, TITLE_MAX);
  if (title) { next.title = title; if (!form.slugEdited && !lockSlug) next.slug = slugify(title); }
  const slug = lockSlug ? null : slugify(str(patch.slug, TITLE_MAX) ?? "");
  if (slug) { next.slug = slug; next.slugEdited = true; }
  for (const k of ["does", "when", "notFor"] as const) { const v = str(patch[k], TEXT_MAX); if (v !== null) next[k] = v; }
  const prompt = str(patch.prompt, PROMPT_MAX);
  if (prompt) next.prompt = hasStatusReport(prompt) ? prompt : `${prompt}\n\n${STATUS_SECTION}`;
  const tools = cleanTools(patch.tools);
  if (tools?.length) next.tools = tools;
  const category = str(patch.category, 40);
  if (category && (CATEGORIES as readonly string[]).includes(category)) next.category = category;
  const tags = cleanTags(patch.tags);
  if (tags !== null) next.tags = tags;
  const icon = cleanIcon(patch.icon);
  if (icon) next.icon = icon;
  return { form: next, changed: FIELD_KEYS.filter((k) => JSON.stringify(next[k]) !== JSON.stringify(form[k])) };
}

/** Lint + scan for a form, as the publish step would run them. */
export function checkForm(form: BotForm) {
  const md = agentMdOf(form);
  return reportOf(lintAgent(md, { license: form.license, type: "worker" }), scanAgent(md));
}
export type Report = ReturnType<typeof checkForm>;

const FINDINGS_SHOWN = 12;
/** What the model sees after update_draft: finding messages only (no draft text). */
export const reportForModel = (changed: string[], r: Report): string =>
  JSON.stringify({
    changed, blocking: !r.ok,
    issues: r.issues.slice(0, FINDINGS_SHOWN).map((i) => i.message),
    scan: r.scan.findings.slice(0, FINDINGS_SHOWN).map((f) => `${f.severity}: ${f.message}`),
  });

export const summaryOf = (v: unknown): string => str(v, SUMMARY_MAX) ?? "";

/** Edit-mode extras: the suggested bump and a one-line changelog. */
export const proposalMeta = (input: Raw): { bump: (typeof BUMPS)[number]; changelog: string } => ({
  bump: (BUMPS as readonly unknown[]).includes(input.bump) ? (input.bump as (typeof BUMPS)[number]) : "patch",
  changelog: str(input.changelog, CHANGELOG_MAX) ?? "",
});

/** `ask` event body from the ask_user input; null when there is no question. */
export function parseAsk(id: string, input: Raw) {
  const question = str(input.question, QUESTION_MAX);
  if (!question) return null;
  const choices = (Array.isArray(input.choices) ? input.choices : []).map((c) => str(c, CHOICE_MAX)).filter((c): c is string => !!c).slice(0, CHOICES_MAX);
  return { id, question, choices, allowFree: input.allowFree !== false };
}

export const declineCategory = (v: unknown): DeclineCategory =>
  (DECLINE_CATEGORIES as readonly unknown[]).includes(v) ? (v as DeclineCategory) : "other";
