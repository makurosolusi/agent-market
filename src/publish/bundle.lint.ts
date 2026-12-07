/** Hard lint gate for the Agent Skill files of a version: paths, caps, UTF-8 text and the SKILL.md rules (docs/contract.md "Skill bundle"). */
import { assertBundle, assertTextContent } from "../contract/contract.bundle.ts";
import { ContractError } from "../contract/contract.check.ts";
import { sha256Hex } from "../contract/contract.signature.ts";
import { BUNDLE_MODES, MAX_BUNDLE_FILES, type BundleFile } from "../contract/contract.types.ts";
import type { StoredFile } from "../db/version.files.repository.ts";
import { AgentParseError, parseAgentMd, type FmValue } from "./agent.parse.ts";
import type { LintIssue } from "./agent.lint.ts";

/** A file as the author sends it: UTF-8 text. */
export interface InputFile { path: string; content: string; mode: string }
export interface BundleCheck {
  issues: LintIssue[];
  /** Advice that never refuses the publish. */
  warnings: string[];
  /** Manifest entries (size and sha256 computed here from the content); empty when there are no files or they are invalid. */
  files: BundleFile[];
}

export const FORBIDDEN_SKILL_KEYS = ["allowed-tools", "hooks", "context", "agent"] as const;
// Any fence of 3+ backticks followed by `!` (anywhere in the line) or an inline !` span runs a command when the skill loads.
const SHELL_BLOCK = /`{3,}\s*!|!`/;
/** A frontmatter value as a list (comma string, inline or block list). */
export const fmList = (v: FmValue | undefined): string[] => (typeof v === "string" ? v.split(",").map((t) => t.trim()).filter(Boolean) : Array.isArray(v) ? v : []);

/** Parses the `files` field of a request body; returns an error message instead of throwing. */
export function parseFilesField(v: unknown): InputFile[] | string {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return "files must be an array";
  if (v.length > MAX_BUNDLE_FILES) return `at most ${MAX_BUNDLE_FILES} files`;
  const out: InputFile[] = [];
  for (const [i, f] of v.entries()) {
    if (!f || typeof f !== "object" || typeof f.path !== "string" || typeof f.content !== "string") return `files[${i}] needs a string path and content`;
    if (f.mode !== undefined && typeof f.mode !== "string") return `files[${i}].mode must be a string`;
    out.push({ path: f.path, content: f.content, mode: f.mode ?? BUNDLE_MODES[0] });
  }
  return out;
}

/** Manifest entry plus stored body for each input file. */
export const toStoredFiles = (files: readonly InputFile[]): StoredFile[] =>
  files.map((f) => ({ path: f.path, size: Buffer.byteLength(f.content), sha256: sha256Hex(f.content), mode: f.mode as BundleFile["mode"], body: f.content }));

/** Checks `files` against the agent's frontmatter (`name`, `skills`, `tools`); no files = nothing to check. */
export function lintBundle(files: readonly InputFile[], agent: { name?: string; skills: string[]; tools: string[] }): BundleCheck {
  const issues: LintIssue[] = [];
  const warnings: string[] = [];
  if (!files.length) return { issues, warnings, files: [] };
  const issue = (code: string, message: string, file?: string, line?: number) => void issues.push({ code, message, field: file ? `files:${file}` : "files", line });

  const entries = toStoredFiles(files).map(({ body: _body, ...e }) => e);
  try {
    assertBundle(entries);
    for (const f of files) {
      // A lone surrogate encodes as U+FFFD, so size and sha would describe different bytes than the author sent.
      if (!f.content.isWellFormed()) throw new ContractError(f.path, "contains a lone surrogate (invalid Unicode)");
      assertTextContent(new TextEncoder().encode(f.content), f.path);
    }
  } catch (e) {
    if (!(e instanceof ContractError)) throw e;
    issue("bad_bundle", e.message);
    return { issues, warnings, files: [] };
  }

  const skill = files.find((f) => f.path === "SKILL.md")!;
  try {
    const p = parseAgentMd(skill.content);
    if (p.fm.name !== agent.name) issue("skill_name", `SKILL.md name must equal the agent name "${agent.name ?? ""}"`, "SKILL.md", p.keyLines.name);
    if (!agent.name || !agent.skills.includes(agent.name)) issue("skill_not_listed", `the agent's frontmatter must list the skill: skills: [${agent.name ?? "<name>"}]`);
    for (const k of Object.keys(p.fm)) {
      const norm = k.toLowerCase().replace(/_/g, "-"); // Claude Code reads Allowed-Tools and allowed_tools the same way
      if ((FORBIDDEN_SKILL_KEYS as readonly string[]).includes(norm)) issue("skill_forbidden_key", `SKILL.md key "${k}" is not allowed in market skills`, "SKILL.md", p.keyLines[k]);
      if (norm === "disable-model-invocation" && String(p.fm[k]).toLowerCase() === "true") issue("skill_forbidden_key", `SKILL.md key "${k}: true" is not allowed (the agent could not load its skill)`, "SKILL.md", p.keyLines[k]);
    }
  } catch (e) {
    if (!(e instanceof AgentParseError)) throw e;
    issue("skill_frontmatter", e.message.replace("agent.md", "SKILL.md"), "SKILL.md", e.line);
  }
  skill.content.split(/\r?\n/).forEach((l, i) => { if (SHELL_BLOCK.test(l)) issue("skill_shell_block", "SKILL.md must not run shell commands while loading (no !`cmd` blocks)", "SKILL.md", i + 1); });

  if (files.some((f) => f.path.startsWith("scripts/")) && !agent.tools.some((t) => t.replace(/\(.*$/, "") === "Bash")) {
    warnings.push("the bundle has scripts but the agent's tools do not include Bash, so it cannot run them");
  }
  return { issues, warnings, files: issues.length ? [] : entries };
}
