/** Safety scan for bundle files (plan 7/9): `block` refuses with file:line and never rewrites, `warn` routes the version to review. */
import { isCodePath } from "../db/version.files.repository.ts";
import { BLOB_MIN, HIDDEN, hostAllowed, hostOf, scanAgent, SECRET_SHAPE, type ScanFinding, type ScanResult } from "./agent.scan.ts";

export interface CodeFile { path: string; content: string; mode?: string }

/** SKILL.md and docs under references/ are prompt text the model reads, so the agent.md prose rules apply to them. */
export const isPromptPath = (path: string): boolean => path === "SKILL.md" || (path.startsWith("references/") && /\.(md|txt)$/i.test(path));
// Rules the code scan already runs on every file, or that docs may quote (links, long examples).
const PROSE_SKIP = new Set(["hidden-unicode", "secret-key", "url-not-allowlisted", "base64-blob"]);

/** Longer lines are minified or generated code that a reviewer cannot read. */
export const MAX_CODE_LINE = 2000;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const BLOB = new RegExp(`[A-Za-z0-9+/]{${BLOB_MIN},}={0,2}`);
const EXEC = /\bchild_process\b|\bspawn(?:Sync)?\s*\(|\bexec(?:Sync|File)?\s*\(/;
const DYNAMIC_CODE = /\beval\s*\(|\bnew\s+Function\b/;

/** Scans every bundle file (plus the prose rules on SKILL.md and references); the long-line, exec, eval, URL and blob rules apply to code files only (docs may quote them). */
export function scanCode(files: readonly CodeFile[]): ScanResult {
  const findings: ScanFinding[] = [];
  for (const f of files) {
    const code = isCodePath(f.path, f.mode);
    if (isPromptPath(f.path)) findings.push(...scanAgent(f.content).findings.filter((x) => !PROSE_SKIP.has(x.rule)).map((x) => ({ ...x, file: f.path })));
    f.content.split(/\r?\n/).forEach((text, i) => {
      const add = (rule: string, severity: "warn" | "block", message: string) => findings.push({ file: f.path, rule, severity, line: i + 1, message });
      if (HIDDEN.test(text)) add("hidden-unicode", "block", "hidden zero-width / bidi / tag character");
      if (PRIVATE_KEY.test(text)) add("private-key", "block", "contains a private key block");
      else if (SECRET_SHAPE.test(text)) add("secret-key", "block", "looks like a leaked secret");
      if (!code) return;
      if (text.length > MAX_CODE_LINE) add("long-line", "block", `line is ${text.length} characters (max ${MAX_CODE_LINE}); minified code cannot be reviewed`);
      if (EXEC.test(text)) add("child-process", "warn", "starts another process; a moderator reads it first");
      if (DYNAMIC_CODE.test(text)) add("dynamic-code", "warn", "evaluates code built at run time; a moderator reads it first");
      if (BLOB.test(text)) add("base64-blob", "warn", `base64-like blob over ${BLOB_MIN} chars`);
      for (const m of text.matchAll(/https?:\/\/[^\s)"'<>\]`]+/gi)) {
        const h = hostOf(m[0]);
        if (!h || !hostAllowed(h)) add("url-not-allowlisted", "warn", `link to ${h ?? "an invalid URL"} is not on the allowlist`);
      }
    });
  }
  return { verdict: findings.some((f) => f.severity === "block") ? "block" : findings.length ? "warn" : "pass", findings };
}
