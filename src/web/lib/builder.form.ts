/** Builder form model: the editable bot, its agent.md, where lint/scan findings belong, and the localStorage autosave. */
import type { AgentIcon } from "../../contract/contract.types.ts";
import type { Draft } from "../../builder/builder.service.ts";
import { DEFAULT_BOT } from "../../icons/icon.curated.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../../publish/agent.lint.ts";
import { CATEGORIES } from "./categories.ts";
import type { LintReport } from "./builder.client.ts";

export const STEPS = ["start", "identity", "job", "instructions", "tools", "review"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = { start: "Start", identity: "Identity", job: "Job", instructions: "Instructions", tools: "Tools", review: "Review & publish" };

export interface BotForm {
  title: string;
  slug: string;
  /** True once the author typed a slug; until then it follows the title. */
  slugEdited: boolean;
  icon: AgentIcon;
  category: string;
  tags: string;
  does: string;
  when: string;
  notFor: string;
  prompt: string;
  tools: { name: string; reason: string }[];
  license: string;
  /** Optional advanced frontmatter, written only when set. */
  model: string;
  effort: string;
  /** Raw frontmatter lines of every other key a previous version carried (e.g. `color`), kept as they were. */
  extraFm: string;
}

/** What the author asks the AI for: the goal plus optional structured hints. */
export interface StartInput { goal: string; category: string; tone: string; access: string }

export interface BuilderState { step: Step; start: StartInput; form: BotForm | null }

export const DESCRIPTION_LIMIT = DESCRIPTION_MAX;
export const TITLE_MAX = NAME_MAX;
export const TAGS_MAX = 10;
export const GOAL_MAX = 2000;

/** Report contract every market agent ends with (the AI draft adds the same section when it is missing). */
export const STATUS_SECTION = "## Report\nFinish with a report. First line: `STATUS: DONE | PARTIAL | BLOCKED | FAILED: <one-sentence result>`, then what you changed or found, evidence, and risks.";
export const hasStatusReport = (prompt: string) => /STATUS:/.test(prompt);

/** Example goals offered as one-tap chips. */
export const EXAMPLES = [
  "Red team: find security holes in my web app",
  "Code reviewer for TypeScript PRs",
  "Write release notes from git log",
  "Write missing unit tests for a module",
] as const;

export const TONES = ["", "concise", "friendly", "strict", "teaching"] as const;
export const ACCESS: Record<string, string> = { "": "Let the AI choose", read: "Read only", edit: "Read and edit files", run: "Read, edit and run commands" };

/** Tools grouped by what they let the agent do; together they cover every KNOWN_TOOLS entry. */
export const TOOL_GROUPS: { label: string; hint: string; tools: string[] }[] = [
  { label: "Read", hint: "Look at the code. Safe for almost every agent.", tools: ["Read", "Glob", "Grep"] },
  { label: "Edit", hint: "Change or create files.", tools: ["Edit", "MultiEdit", "Write", "NotebookEdit"] },
  { label: "Run", hint: "Run shell commands. Only when the job needs it.", tools: ["Bash", "BashOutput", "KillShell"] },
  { label: "Web", hint: "Reach the internet.", tools: ["WebFetch", "WebSearch"] },
  { label: "Plan", hint: "Track work and start helpers.", tools: ["Task", "TodoWrite", "SlashCommand", "ExitPlanMode"] },
];

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, NAME_MAX);
const titleOf = (slug: string) => slug.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
const trimDot = (s: string) => s.trim().replace(/[.\s]+$/, "");
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Joins the three job fields into the agent.md description ("<does>. Use when <when>. Not for <notFor>."). */
export function descriptionOf(f: Pick<BotForm, "does" | "when" | "notFor">): string {
  return [trimDot(f.does), f.when.trim() && `Use when ${trimDot(f.when)}`, f.notFor.trim() && `Not for ${trimDot(f.notFor)}`]
    .filter(Boolean).map((s) => `${s}.`).join(" ");
}

/** Splits a description back into does / when / not-for; text without those phrases stays in `does`. */
export function splitDescription(d: string): Pick<BotForm, "does" | "when" | "notFor"> {
  const m = /^(.*?)(?:\s*\bUse (?:it |this )?(?:when|for)\b\s*(.*?))?(?:\s*\b(?:Not for|Do not use (?:it )?for)\b\s*(.*?))?$/is.exec(d.trim());
  return { does: trimDot(m?.[1] ?? d), when: trimDot(m?.[2] ?? ""), notFor: trimDot(m?.[3] ?? "") };
}

export const emptyForm = (): BotForm => ({
  title: "", slug: "", slugEdited: false, icon: { kind: "bot", ...DEFAULT_BOT } as AgentIcon, category: CATEGORIES[0], tags: "",
  does: "", when: "", notFor: "", prompt: `You are ...\n\n## Steps\n1. ...\n\n${STATUS_SECTION}\n`, tools: [{ name: "Read", reason: "" }], license: "MIT",
  model: "", effort: "", extraFm: "",
});

/** Editable form from the AI draft. */
export const formFromDraft = (d: Draft): BotForm => ({
  ...emptyForm(), title: titleOf(d.name), slug: d.name, ...splitDescription(d.description), prompt: d.prompt, tools: d.tools,
  category: d.category, tags: d.tags.join(", "), icon: { kind: "bot", name: d.icon.name, color: d.icon.color } as AgentIcon,
});

/** Title change; the slug follows until the author edits it. */
export const withTitle = (f: BotForm, title: string): BotForm => ({ ...f, title, slug: f.slugEdited ? f.slug : slugify(title) });
export const tagList = (tags: string) => tags.split(",").map((s) => s.trim()).filter(Boolean).slice(0, TAGS_MAX);

const fmScalar = (v: string) => (/^[\w.[\]-]+$/.test(v) ? v : JSON.stringify(v));
/** Optional `key: value` lines (model, effort) then the preserved extra keys; empty when none are set. */
const advancedFm = (f: BotForm) =>
  [f.model?.trim() && `model: ${fmScalar(f.model.trim())}`, f.effort?.trim() && `effort: ${fmScalar(f.effort.trim())}`, f.extraFm?.trim()].filter(Boolean).map((l) => `${l}\n`).join("");

/** agent.md as the server assembles it (src/builder/builder.service.ts buildAgentMd): name, description, tools, any advanced keys, then the prompt. */
export const agentMdOf = (f: BotForm) =>
  `---\nname: ${f.slug}\ndescription: ${JSON.stringify(descriptionOf(f))}\ntools: ${f.tools.map((t) => t.name).join(", ")}\n${advancedFm(f)}---\n${f.prompt}\n`;

/** Hints for the AI from the structured start inputs. */
export function hintsOf(s: StartInput): string {
  return [s.category && `Category: ${s.category}.`, s.tone && `Tone: ${s.tone}.`, s.access && `Tool access: ${ACCESS[s.access]?.toLowerCase()} (least privilege).`]
    .filter(Boolean).join(" ");
}

export type FieldKey = "slug" | "description" | "tools" | "prompt" | "license" | "other";
/** `line`: 1-based prompt line a prompt finding points at, when the scan reports one (the editor marks it). */
export interface Finding { field: FieldKey; blocking: boolean; message: string; line?: number }

const FIELD_OF: Record<string, FieldKey> = { name: "slug", slug: "slug", description: "description", tools: "tools", prompt: "prompt", license: "license" };
/** agent.md line → field, given agentMdOf's fixed layout (line 2 name, 3 description, 4 tools, 6+ prompt). */
const fieldOfLine = (line: number): FieldKey => (line === 2 ? "slug" : line === 3 ? "description" : line === 4 ? "tools" : line >= 6 ? "prompt" : "other");

/** Every lint issue and scan finding, placed at the field it concerns; lint issues and `block` scan hits refuse the publish. */
export function findingsOf(r: LintReport | null): Finding[] {
  if (!r) return [];
  return [
    ...r.issues.map((i) => ({ field: FIELD_OF[i.field ?? ""] ?? (i.line ? fieldOfLine(i.line) : "other"), blocking: true, message: i.message })),
    ...r.scan.findings.map((s) => ({
      field: fieldOfLine(s.line), blocking: s.severity === "block", message: `${s.message} (line ${s.promptLine ?? s.line})`, ...(s.promptLine ? { line: s.promptLine } : {}),
    })),
  ];
}
/** Step that shows a field, so a finding can link to it. */
export const STEP_OF: Record<FieldKey, Step> = { slug: "identity", license: "identity", description: "job", prompt: "instructions", tools: "tools", other: "review" };

/** Local checks that need no server: shown before any lint result arrives and to signed-out authors. */
export function localFindings(f: BotForm): Finding[] {
  const out: Finding[] = [];
  const desc = descriptionOf(f);
  if (!f.slug) out.push({ field: "slug", blocking: true, message: "Give the bot a name." });
  if (desc.length < 20) out.push({ field: "description", blocking: true, message: "Say what the bot does (at least 20 characters)." });
  if (desc.length > DESCRIPTION_LIMIT) out.push({ field: "description", blocking: true, message: `The description is ${desc.length} characters; the limit is ${DESCRIPTION_LIMIT}.` });
  if (!f.tools.length) out.push({ field: "tools", blocking: true, message: "Pick at least one tool." });
  if (!f.prompt.trim()) out.push({ field: "prompt", blocking: true, message: "Write the instructions." });
  else if (!hasStatusReport(f.prompt)) out.push({ field: "prompt", blocking: false, message: "Add the STATUS report so claude-manager can read the result." });
  return out;
}

export const AUTOSAVE_KEY = "agent-market:builder:v1";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Saved builder state, or null when nothing (valid) is saved. */
export function loadSaved(s: Store | undefined): (BuilderState & { savedAt: number }) | null {
  try {
    const v = JSON.parse(s?.getItem(AUTOSAVE_KEY) ?? "null");
    return v && (STEPS as readonly string[]).includes(v.step) && v.start && typeof v.savedAt === "number" ? v : null;
  } catch {
    return null; // corrupt or foreign value: start fresh rather than crash the page
  }
}
export const saveState = (s: Store | undefined, st: BuilderState, now = Date.now()) => s?.setItem(AUTOSAVE_KEY, JSON.stringify({ ...st, savedAt: now }));
export const clearSaved = (s: Store | undefined) => s?.removeItem(AUTOSAVE_KEY);

/** Findings to show for a form: the server's lint + scan (plus local warnings) when signed in and checked, else the local checks. */
export const formFindings = (f: BotForm, lint: LintReport | null, signedIn: boolean): Finding[] =>
  signedIn && lint ? [...findingsOf(lint), ...localFindings(f).filter((x) => !x.blocking)] : localFindings(f);

/** Field an API error blames (`field` in the error body), if it is one the editor shows. */
export const FIELD_OF_ERROR: Record<string, FieldKey> = { slug: "slug", name: "slug", license: "license", tools: "tools", description: "description" };
