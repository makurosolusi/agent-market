import { useRef } from "react";
import type { AgentIcon } from "../../contract/contract.types.ts";
import {
  descriptionOf, DESCRIPTION_LIMIT, hasStatusReport, slugify, STATUS_SECTION, tagList, TAGS_MAX, TITLE_MAX, TOOL_GROUPS, withTitle, wordCount,
  type BotForm, type FieldKey, type Finding,
} from "@/lib/builder.form.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { toolRisk } from "@/lib/tool.risk.ts";
import { IconPicker } from "@/components/icon.picker.tsx";
import { Field, FindingList, inputCls, StepSection } from "@/components/builder.fields.tsx";
import { cn } from "@/lib/cn.ts";
import { PromptEditor, type PromptEditorRef } from "@/components/prompt.editor.tsx";

/** `lockSlug`: the slug of a published bot cannot change (edit mode). */
export interface SectionProps { form: BotForm; set: (f: BotForm) => void; findings: Finding[]; lockSlug?: boolean }
const at = (fs: Finding[], k: FieldKey) => fs.filter((f) => f.field === k);
const RISK_TONE = { low: "bg-ok-bg text-ok", medium: "bg-warn-bg text-warn", high: "bg-danger-bg text-danger" } as const;
/** Rough word budget behind the server's ~8000-token prompt cap (about 0.75 words per token). */
const PROMPT_WORD_BUDGET = 6000;

export function IdentitySection({ form, set, findings, lockSlug }: SectionProps) {
  return (
    <StepSection title="Identity" intro="How the bot appears in the market: its face, name and where people find it.">
      <Field label="Name" hint="Short and specific, e.g. “PR Reviewer”." count={{ n: form.title.length, max: TITLE_MAX }}>
        <input value={form.title} maxLength={TITLE_MAX} onChange={(e) => set(withTitle(form, e.target.value))} className={inputCls} autoComplete="off" />
      </Field>
      <Field label="Slug" hint={lockSlug ? "Fixed after publishing: hire commands and links use it." : <>Used in the hire command and the URL. Lowercase letters, digits and “-”. {form.slugEdited && <button type="button" className="underline" onClick={() => set({ ...form, slugEdited: false, slug: slugify(form.title) })}>Reset from name</button>}</>} findings={at(findings, "slug")}>
        <input value={form.slug} readOnly={lockSlug} maxLength={TITLE_MAX} onChange={(e) => set({ ...form, slugEdited: true, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") })} className={`${inputCls} font-mono`} autoComplete="off" spellCheck={false} />
      </Field>
      <IconPicker value={form.icon} onChange={(icon: AgentIcon) => set({ ...form, icon })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category" hint="The market filter it shows under.">
          <select value={form.category} onChange={(e) => set({ ...form, category: e.target.value })} className={inputCls}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        </Field>
        <Field label="Tags" hint={`Comma separated, up to ${TAGS_MAX}. Shown as skills.`} count={{ n: tagList(form.tags).length, max: TAGS_MAX, unit: "tags" }}>
          <input value={form.tags} onChange={(e) => set({ ...form, tags: e.target.value })} className={inputCls} placeholder="e.g. typescript, review" />
        </Field>
      </div>
      <Field label="License" hint="SPDX id, e.g. MIT or Apache-2.0." findings={at(findings, "license")}>
        <input value={form.license} onChange={(e) => set({ ...form, license: e.target.value })} className={`${inputCls} sm:max-w-48`} />
      </Field>
    </StepSection>
  );
}

export function JobSection({ form, set, findings }: SectionProps) {
  const total = descriptionOf(form).length;
  return (
    <StepSection title="Job" intro="Claude Code reads this to decide when to call the bot, and people read it on the card. Be concrete.">
      <Field label="What it does" hint="Start with a verb: “Reviews…”, “Writes…”, “Finds…”." count={{ n: total, max: DESCRIPTION_LIMIT, unit: "chars in all" }}>
        <textarea rows={3} value={form.does} onChange={(e) => set({ ...form, does: e.target.value })} className={`${inputCls} py-2`} placeholder="Reviews TypeScript pull requests for bugs and missing tests" />
      </Field>
      <Field label="Use it when" hint="The situation that should trigger it.">
        <input value={form.when} onChange={(e) => set({ ...form, when: e.target.value })} className={inputCls} placeholder="a PR is ready for review" />
      </Field>
      <Field label="Not for" hint="What it should not be used for; helps Claude pick the right bot.">
        <input value={form.notFor} onChange={(e) => set({ ...form, notFor: e.target.value })} className={inputCls} placeholder="style nits or large rewrites" />
      </Field>
      <div>
        <p className="text-xs text-muted-foreground">Description as published</p>
        <p className="mt-1 rounded-md bg-muted p-2 text-sm break-words">{descriptionOf(form) || "—"}</p>
        <FindingList findings={at(findings, "description")} />
      </div>
    </StepSection>
  );
}

export function InstructionsSection({ form, set, findings }: SectionProps) {
  const words = wordCount(form.prompt);
  const editor = useRef<PromptEditorRef>(null);
  const promptFindings = at(findings, "prompt");
  return (
    <StepSection title="Instructions" intro="The system prompt: who the bot is, the steps it follows, what it must not do.">
      {!hasStatusReport(form.prompt) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-warn-bg p-2 text-sm text-warn">
          <span>claude-manager reads a final <code>STATUS:</code> line from every bot. Add the report section?</span>
          <button type="button" className="min-h-11 rounded-md border border-current px-3 font-medium" onClick={() => set({ ...form, prompt: `${form.prompt.trimEnd()}\n\n${STATUS_SECTION}\n` })}>Add report section</button>
        </div>
      )}
      <Field label="Prompt" hint="Markdown. Use headings (## Steps, ## Rules) and end with the STATUS report." count={{ n: words, max: PROMPT_WORD_BUDGET, unit: "words" }} findings={promptFindings} onPick={(f) => f.line && editor.current?.reveal(f.line)}>
        <PromptEditor ref={editor} value={form.prompt} onChange={(prompt) => set({ ...form, prompt })} findings={promptFindings} />
      </Field>
    </StepSection>
  );
}

export function ToolsSection({ form, set, findings }: SectionProps) {
  const on = (t: string) => form.tools.some((x) => x.name === t);
  const toggle = (t: string) => set({ ...form, tools: on(t) ? form.tools.filter((x) => x.name !== t) : [...form.tools, { name: t, reason: "" }] });
  return (
    <StepSection title="Tools" intro="Least privilege: pick only what the job needs. People see every tool with its risk before they hire the bot, and high-risk tools get a closer review.">
      <FindingList findings={at(findings, "tools")} />
      {TOOL_GROUPS.map((g) => (
        <fieldset key={g.label} className="rounded-xl border p-3">
          <legend className="px-1 text-sm font-medium">{g.label}</legend>
          <p className="text-xs text-muted-foreground">{g.hint}</p>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {g.tools.map((t) => {
              const r = toolRisk(t);
              const reason = form.tools.find((x) => x.name === t)?.reason;
              return (
                <li key={t}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-surface-hover">
                    <input type="checkbox" checked={on(t)} onChange={() => toggle(t)} className="size-4" />
                    <span className="font-mono text-sm">{t}</span>
                    <span className="text-xs text-muted-foreground">{r.label}</span>
                    <span className={cn("ml-auto shrink-0 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-xs font-medium", RISK_TONE[r.level])}>{r.level === "low" ? "Low" : r.level === "medium" ? "Medium" : "High"} risk</span>
                  </label>
                  {reason && <p className="pl-8 text-xs text-muted-foreground">Why: {reason}</p>}
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
      <details className="rounded-xl border p-3" open={!!(form.model || form.effort)}>
        <summary className="cursor-pointer text-sm font-medium">Advanced (optional)</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Field label="Model" hint="Leave empty to use the hirer's default, e.g. sonnet, opus or haiku.">
            <input value={form.model ?? ""} onChange={(e) => set({ ...form, model: e.target.value })} className={inputCls} placeholder="inherit" />
          </Field>
          <Field label="Effort" hint="How hard it thinks, e.g. low, medium or high. Empty keeps the default.">
            <input value={form.effort ?? ""} onChange={(e) => set({ ...form, effort: e.target.value })} className={inputCls} placeholder="default" />
          </Field>
        </div>
      </details>
    </StepSection>
  );
}

/** Editor sections by step. */
export const SECTIONS = { identity: IdentitySection, job: JobSection, instructions: InstructionsSection, tools: ToolsSection } as const;
