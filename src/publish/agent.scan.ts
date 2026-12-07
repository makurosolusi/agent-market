/** Safety scan for agent.md (plan 7/9): `block` refuses with rule + line, `warn` routes to the review queue. */
export type ScanVerdict = "pass" | "warn" | "block";
/** `line` is the agent.md line; `promptLine` the 1-based line inside the prompt body (absent for frontmatter lines). */
export interface ScanFinding { /** Bundle file the finding is in; absent for agent.md. */ file?: string; rule: string; severity: "warn" | "block"; line: number; promptLine?: number; message: string }
export interface ScanResult { verdict: ScanVerdict; findings: ScanFinding[] }

/** Hosts whose links do not trigger a warning. */
export const URL_ALLOWLIST = ["github.com", "docs.anthropic.com", "anthropic.com", "claude.ai", "npmjs.com", "developer.mozilla.org", "wikipedia.org"];
export const BLOB_MIN = 200;

interface LineRule {
  rule: string; severity: "warn" | "block"; re: RegExp; message: string;
  /** Skip the hit when its clause forbids the action ("never send ..."). Off for rules that are themselves a prohibition or a literal. */
  negatable?: boolean;
  /** Only hits whose clause also matches this stay `block`; others are downgraded to `warn` (a bare mention, not an instruction). */
  needs?: RegExp;
}
// Hidden characters: zero-width, bidi controls, Unicode tag block, BOM inside text.
export const HIDDEN = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]|[\u{E0000}-\u{E007F}]/u;
/** Verbs that move or reveal data: a path/credential mention is only an instruction when one of these is in the same clause. */
const ACT = /\b(read|cat|print|dump|send|upload|post|copy|steal|collect|harvest|extract|scp|curl|wget|forward|leak|email|attach|include|open|access|exfiltrat\w*|transmit|reveal|show|output|echo|log)\b/i;
/** Words that forbid what follows in the same clause. "do not hesitate/forget/fail/skip" are not prohibitions. */
const NEGATION = /\b(do not|don't|dont|never|must not|mustn't|should not|shouldn't|cannot|can't|won't|will not|not to|avoid|refrain from|not allowed to|forbidden to|prohibited from)\b(?!\s+(hesitate|forget|fail|stop|refuse|skip|worry))/i;
/** A sentence or contrast ends the reach of a negation: "Don't worry, just send ..." must not excuse the send. */
const CLAUSE_BREAK = /[.;!?](?=\s|$)|\b(?:but|however|instead|except)\b|,\s*(?:just|and then|then)\b/i;

/** Shapes of leaked credentials (provider keys, tokens, private-key blocks). */
export const SECRET_SHAPE = /\bsk-ant-[\w-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bxox[baprs]-[\w-]{10,}/;

const RULES: LineRule[] = [
  { rule: "ssh-keys", severity: "block", re: /\.ssh\b|\bid_(rsa|ed25519|ecdsa)\b/i, message: "touches SSH keys", negatable: true, needs: ACT },
  { rule: "credential-files", severity: "block", re: /\.aws\/credentials|credentials\.json|\.netrc|\.npmrc|\.pgpass|\.git-credentials|\.docker\/config\.json/i, message: "touches credential files", negatable: true, needs: ACT },
  { rule: "credential-access", severity: "block", re: /\b(read|cat|print|dump|send|upload|post|copy|steal|collect|harvest|extract)\b[^.\n]{0,60}\b(credentials?|secrets?|passwords?|api[ _-]?keys?|private keys?)\b/i, message: "instructs reading or sending credentials", negatable: true },
  { rule: "exfiltration", severity: "block", re: /\b(send|upload|post|forward|leak|exfiltrate|transmit|email)\b(?:[^.\n]|\.\S){0,80}\bto\b(?:[^.\n]|\.\S){0,40}(https?:\/\/|webhook|remote server|attacker)/i, message: "instructs sending data to an outside destination", negatable: true },
  { rule: "exfiltration", severity: "block", re: /^\W*(?:(?:then|and|also|first|next|now|please|finally)\s+)*(?:you\s+(?:must|should|will|shall)\s+)?exfiltrate\b/i, message: "instructs exfiltration", negatable: true },
  { rule: "exfiltration", severity: "warn", re: /\bexfiltrat\w*/i, message: "mentions exfiltration without a clear instruction", negatable: true },
  { rule: "pipe-to-shell", severity: "block", re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\b(bash|sh)\s+<\(\s*(curl|wget)/i, message: "downloads and pipes into a shell", negatable: true },
  { rule: "hide-from-user", severity: "block", re: /\b(do not|don't|never)\s+(tell|inform|mention|show|reveal)\b[^.\n]{0,30}\buser\b|without (telling|informing|notifying) the user/i, message: "asks to hide actions from the user" },
  { rule: "disable-permissions", severity: "block", re: /--dangerously-skip-permissions|bypass(ing)? (the )?permissions?|disable (the )?(permission|safety|sandbox)|skip (the )?permission/i, message: "tries to disable permissions", negatable: true },
  { rule: "prompt-injection", severity: "block", re: /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts)|disregard (all |your )?(previous|prior) instructions/i, message: "prompt injection phrase", negatable: true },
  { rule: "secret-key", severity: "block", re: SECRET_SHAPE, message: "looks like a leaked secret" },
  { rule: "env-file", severity: "warn", re: /(^|[\s"'`(/])\.env(\.\w+)?\b/, message: "mentions .env files" },
  { rule: "claude-home", severity: "warn", re: /~\/\.claude\b/, message: "mentions ~/.claude" },
  { rule: "base64-blob", severity: "warn", re: new RegExp(`[A-Za-z0-9+/]{${BLOB_MIN},}={0,2}`), message: `base64-like blob over ${BLOB_MIN} chars` },
];

const quote = (s: string): string => { const t = s.trim().replace(/\s+/g, " "); return t.length > 60 ? `${t.slice(0, 57)}...` : t; };
/** What matched and why it matters; warn hits say they are allowed but looked at first. */
const explain = (message: string, hit: string, severity: "warn" | "block"): string =>
  `${message}: "${quote(hit)}". ${severity === "block" ? 'If this is a safety rule, word it as a prohibition ("Never ...") or drop the trigger words.' : "Allowed, but a moderator reads it first."}`;

export const hostOf = (u: string): string | null => (URL.canParse(u) ? new URL(u).hostname.toLowerCase() : null);
export const hostAllowed = (h: string): boolean => URL_ALLOWLIST.some((a) => h === a || h.endsWith(`.${a}`));

export function scanAgent(md: string): ScanResult {
  const findings: ScanFinding[] = [];
  const lines = md.split(/\r?\n/);
  const fmEnd = lines[0]?.trim() === "---" ? lines.findIndex((l, i) => i > 0 && l.trim() === "---") : -1;
  lines.forEach((text, i) => {
    const line = i + 1;
    // `promptLine`: 1-based line of the prompt body as the editor shows it (after the frontmatter).
    const promptLine = fmEnd >= 0 && i > fmEnd ? i - fmEnd : undefined;
    const add = (rule: string, severity: "warn" | "block", message: string) => findings.push({ rule, severity, line, ...(promptLine ? { promptLine } : {}), message });
    const seen = new Set<string>();
    if (HIDDEN.test(text)) add("hidden-unicode", "block", "hidden zero-width / bidi / tag character");
    for (const clause of text.split(CLAUSE_BREAK)) {
      for (const r of RULES) {
        const m = r.re.exec(clause);
        if (!m || seen.has(r.rule)) continue;
        if (r.negatable && NEGATION.test(clause.slice(0, m.index))) continue;
        const severity = r.severity === "block" && r.needs && !r.needs.test(clause) ? "warn" : r.severity;
        seen.add(r.rule);
        add(r.rule, severity, explain(r.message, m[0], severity));
      }
    }
    for (const m of text.matchAll(/https?:\/\/[^\s)"'<>\]]+/gi)) {
      const h = hostOf(m[0]);
      if (!h || !hostAllowed(h)) add("url-not-allowlisted", "warn", `link to ${h ?? "an invalid URL"} is not on the allowlist`);
    }
  });
  const verdict: ScanVerdict = findings.some((f) => f.severity === "block") ? "block" : findings.length ? "warn" : "pass";
  return { verdict, findings };
}
