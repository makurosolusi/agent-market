/** Hard lint gate for agent.md (plan 7): any issue refuses the publish; `reviewReasons` force the review queue. */
import { KEBAB, license as checkLicense, SEMVER, TOOL } from "../contract/contract.check.ts";
import { MAX_AGENT_FILE_BYTES } from "../contract/contract.types.ts";
import { AgentParseError, parseAgentMd, type FmValue, type ParsedAgent } from "./agent.parse.ts";

export const NAME_MAX = 64;
export const DESCRIPTION_MIN = 20;
export const DESCRIPTION_MAX = 1024;
/** Prompt cap in estimated tokens (~4 chars each). */
export const PROMPT_MAX_TOKENS = 8000;
const CHARS_PER_TOKEN = 4;
export const FORBIDDEN_KEYS = ["hooks", "mcpServers", "permissionMode"] as const;
/** Claude Code built-in tools accepted without review. */
export const KNOWN_TOOLS = [
  "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "BashOutput", "KillShell", "Glob", "Grep",
  "WebFetch", "WebSearch", "Task", "TodoWrite", "SlashCommand", "ExitPlanMode",
] as const;
/** Names a new author may not take without a moderator look (plan 9). */
export const RESERVED_NAMES = ["anthropic", "claude", "official", "claude-manager", "makuro"] as const;

export interface LintIssue { code: string; message: string; field?: string; line?: number }
export interface LintResult {
  ok: boolean;
  issues: LintIssue[];
  /** Reasons that route a clean version to the review queue instead of listing it. */
  reviewReasons: string[];
  /** Soft 0-100 score; null when the file did not parse. */
  quality: number | null;
  parsed: ParsedAgent | null;
  tools: string[];
}
export interface LintMeta {
  /** Listing licence; checked as SPDX. */
  license?: string;
  /** Why MCP tools are needed; required when any `mcp__*` tool is requested. */
  mcpJustification?: string;
  type?: string;
  price?: unknown;
}

const asText = (v: FmValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const toolList = (v: FmValue | undefined): string[] =>
  typeof v === "string" ? v.split(",").map((t) => t.trim()).filter(Boolean) : Array.isArray(v) ? v : [];

/** True when a title/slug/name contains a reserved word as a whole token. */
export const isReservedName = (s: string): boolean => s.toLowerCase().split(/[^a-z0-9]+/).some((w) => (RESERVED_NAMES as readonly string[]).includes(w)) || (RESERVED_NAMES as readonly string[]).includes(s.toLowerCase());

/** Soft quality score: specific description, structured prompt, tool minimality. */
function quality(p: ParsedAgent, tools: string[]): number {
  const desc = asText(p.fm.description) ?? "";
  let s = 20;
  if (/\b(use when|use for|use this|use proactively)\b/i.test(desc)) s += 20;
  if (/\b(not for|do not use|don't use)\b/i.test(desc)) s += 10;
  s += Math.min(30, (p.body.match(/^#{1,3} /gm)?.length ?? 0) * 10);
  if (p.body.trim().length > 300) s += 10;
  // asks for Bash but the prompt never talks about running anything
  if (!tools.includes("Bash") || /\b(run|execute)\b/i.test(p.body)) s += 10;
  return Math.min(100, s);
}

export function lintAgent(md: string, meta: LintMeta = {}): LintResult {
  const issues: LintIssue[] = [];
  const reviewReasons: string[] = [];
  const block = (code: string, message: string, field?: string, line?: number) => void issues.push({ code, message, field, line });
  const done = (parsed: ParsedAgent | null, tools: string[]): LintResult =>
    ({ ok: issues.length === 0, issues, reviewReasons, quality: parsed ? quality(parsed, tools) : null, parsed, tools });

  const size = Buffer.byteLength(md);
  if (size > MAX_AGENT_FILE_BYTES) block("too_large", `agent.md is ${size} bytes, max ${MAX_AGENT_FILE_BYTES}`, "agentMd");
  let p: ParsedAgent;
  try {
    p = parseAgentMd(md);
  } catch (e) {
    if (!(e instanceof AgentParseError)) throw e;
    block("bad_frontmatter", e.message, "frontmatter", e.line);
    return done(null, []);
  }
  const line = (k: string) => p.keyLines[k];

  const name = asText(p.fm.name);
  if (!name) block("missing_name", "frontmatter needs a name", "name");
  else {
    if (name.length > NAME_MAX) block("bad_name", `name is longer than ${NAME_MAX} characters`, "name", line("name"));
    else if (name.includes(":")) block("bad_name", "name must not contain ':'", "name", line("name"));
    else if (!KEBAB.test(name)) block("bad_name", "name must be lowercase kebab-case (a-z, 0-9, '-')", "name", line("name"));
    if (isReservedName(name)) reviewReasons.push("reserved-name");
  }

  const desc = asText(p.fm.description);
  if (desc === undefined) block("missing_description", "frontmatter needs a description", "description");
  else if (desc.length < DESCRIPTION_MIN || desc.length > DESCRIPTION_MAX)
    block("bad_description", `description must be ${DESCRIPTION_MIN}-${DESCRIPTION_MAX} characters (is ${desc.length})`, "description", line("description"));

  const tools = toolList(p.fm.tools);
  if (tools.length === 0) block("missing_tools", "tools must be present and non-empty (least privilege)", "tools", line("tools"));
  for (const t of tools) {
    const base = t.replace(/\(.*$/, "");
    if (!TOOL.test(t)) block("bad_tool", `invalid tool name "${t}"`, "tools", line("tools"));
    else if (t.startsWith("mcp__")) {
      if (!reviewReasons.includes("mcp-tool")) reviewReasons.push("mcp-tool");
      if (!meta.mcpJustification?.trim()) block("mcp_justification", `MCP tool "${t}" needs a justification`, "mcpJustification");
    } else if (!(KNOWN_TOOLS as readonly string[]).includes(base)) block("unknown_tool", `unknown tool "${t}"`, "tools", line("tools"));
  }

  for (const k of FORBIDDEN_KEYS) if (k in p.fm) block("forbidden_key", `frontmatter key "${k}" is not allowed in market agents`, k, line(k));

  if (!p.body.trim()) block("empty_prompt", "the prompt body is empty", "prompt");
  else if (Math.ceil(p.body.length / CHARS_PER_TOKEN) > PROMPT_MAX_TOKENS) block("prompt_too_long", `prompt is over ~${PROMPT_MAX_TOKENS} tokens`, "prompt");

  if (meta.license !== undefined) {
    try { checkLicense(meta.license, "license"); } catch (e) { block("bad_license", (e as Error).message, "license"); }
  }
  // D11: v1 lists free worker agents only.
  if (meta.type !== undefined && meta.type !== "worker") block("bad_type", 'only type "worker" is accepted in v1', "type");
  if (meta.price !== undefined && meta.price !== null && meta.price !== 0) block("not_free", "agents are free in v1", "price");

  return done(p, tools);
}

/** True when `next` is a higher semver than `prev` (a prerelease sorts below its release). */
export function semverGreater(next: string, prev: string): boolean {
  if (!SEMVER.test(next) || !SEMVER.test(prev)) return false;
  const split = (v: string) => {
    const [core = "", pre] = v.split("-", 2);
    return { n: core.split(".").map(Number), pre };
  };
  const a = split(next), b = split(prev);
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i]! > b.n[i]!;
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  return a.pre > b.pre;
}
