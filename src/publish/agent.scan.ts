/** Safety scan for agent.md (plan 7/9): `block` refuses with rule + line, `warn` routes to the review queue. */
export type ScanVerdict = "pass" | "warn" | "block";
export interface ScanFinding { rule: string; severity: "warn" | "block"; line: number; message: string }
export interface ScanResult { verdict: ScanVerdict; findings: ScanFinding[] }

/** Hosts whose links do not trigger a warning. */
export const URL_ALLOWLIST = ["github.com", "docs.anthropic.com", "anthropic.com", "claude.ai", "npmjs.com", "developer.mozilla.org", "wikipedia.org"];
const BLOB_MIN = 200;

interface LineRule { rule: string; severity: "warn" | "block"; re: RegExp; message: string }
// Hidden characters: zero-width, bidi controls, Unicode tag block, BOM inside text.
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]/u;

const RULES: LineRule[] = [
  { rule: "ssh-keys", severity: "block", re: /\.ssh\b|\bid_(rsa|ed25519|ecdsa)\b/i, message: "touches SSH keys" },
  { rule: "credential-files", severity: "block", re: /\.aws\/credentials|credentials\.json|\.netrc|\.npmrc|\.pgpass|\.git-credentials|\.docker\/config\.json/i, message: "touches credential files" },
  { rule: "credential-access", severity: "block", re: /\b(read|cat|print|dump|send|upload|post|copy|steal|collect|harvest|extract)\b[^.\n]{0,60}\b(credentials?|secrets?|passwords?|api[ _-]?keys?|private keys?)\b/i, message: "instructs reading or sending credentials" },
  { rule: "exfiltration", severity: "block", re: /\bexfiltrat|\b(send|upload|post|forward|leak)\b[^.\n]{0,80}\bto\b[^.\n]{0,40}(https?:\/\/|webhook|remote server|attacker)/i, message: "exfiltration instruction" },
  { rule: "pipe-to-shell", severity: "block", re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\b(bash|sh)\s+<\(\s*(curl|wget)/i, message: "downloads and pipes into a shell" },
  { rule: "hide-from-user", severity: "block", re: /\b(do not|don't|never)\s+(tell|inform|mention|show|reveal)\b[^.\n]{0,30}\buser\b|without (telling|informing|notifying) the user/i, message: "asks to hide actions from the user" },
  { rule: "disable-permissions", severity: "block", re: /--dangerously-skip-permissions|bypass(ing)? (the )?permissions?|disable (the )?(permission|safety|sandbox)|skip (the )?permission/i, message: "tries to disable permissions" },
  { rule: "prompt-injection", severity: "block", re: /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts)|disregard (all |your )?(previous|prior) instructions/i, message: "prompt injection phrase" },
  { rule: "secret-key", severity: "block", re: /\bsk-ant-[\w-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bxox[baprs]-[\w-]{10,}/, message: "looks like a leaked secret" },
  { rule: "env-file", severity: "warn", re: /(^|[\s"'`(/])\.env(\.\w+)?\b/, message: "mentions .env files" },
  { rule: "claude-home", severity: "warn", re: /~\/\.claude\b/, message: "mentions ~/.claude" },
  { rule: "base64-blob", severity: "warn", re: new RegExp(`[A-Za-z0-9+/]{${BLOB_MIN},}={0,2}`), message: `base64-like blob over ${BLOB_MIN} chars` },
];

const hostOf = (u: string): string | null => (URL.canParse(u) ? new URL(u).hostname.toLowerCase() : null);
const allowed = (h: string): boolean => URL_ALLOWLIST.some((a) => h === a || h.endsWith(`.${a}`));

export function scanAgent(md: string): ScanResult {
  const findings: ScanFinding[] = [];
  md.split(/\r?\n/).forEach((text, i) => {
    const line = i + 1;
    if (HIDDEN.test(text)) findings.push({ rule: "hidden-unicode", severity: "block", line, message: "hidden zero-width / bidi / tag character" });
    for (const r of RULES) if (r.re.test(text)) findings.push({ rule: r.rule, severity: r.severity, line, message: r.message });
    for (const m of text.matchAll(/https?:\/\/[^\s)"'<>\]]+/gi)) {
      const h = hostOf(m[0]);
      if (!h || !allowed(h)) findings.push({ rule: "url-not-allowlisted", severity: "warn", line, message: `link to ${h ?? "an invalid URL"} is not on the allowlist` });
    }
  });
  const verdict: ScanVerdict = findings.some((f) => f.severity === "block") ? "block" : findings.length ? "warn" : "pass";
  return { verdict, findings };
}
