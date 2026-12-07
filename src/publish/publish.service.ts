/** Publish pipeline: lint (agent.md + bundle) -> scan (agent.md + code) -> semver check -> sign -> publishVersion (D10 queue inside). No HTTP here. */
import type { Database } from "bun:sqlite";
import { sha256Hex } from "../contract/contract.signature.ts";
import { SEMVER } from "../contract/contract.check.ts";
import type { Agent, PublishResult } from "../db/index.ts";
import { isCodePath, logModeration, previousVisibleFiles, publishVersion } from "../db/index.ts";
import type { Signer } from "../signing/key.store.ts";
import { isReservedName, lintAgent, semverGreater, type LintIssue, type LintMeta, type LintResult } from "./agent.lint.ts";
import { scanAgent, type ScanFinding, type ScanResult } from "./agent.scan.ts";
import { fmList, lintBundle, toStoredFiles, type BundleCheck, type InputFile } from "./bundle.lint.ts";
import { scanCode } from "./code.scan.ts";

export interface PublishInput { agentMd: string; version: string; changelog?: string; meta?: LintMeta; /** Agent Skill files (UTF-8 text). */ files?: InputFile[]; /** Staff skip the code review. */ staff?: boolean; /** false = list at once (review off, or the author is staff). Default true. */ requireReview?: boolean }
export interface PublishError {
  status: number;
  code: string;
  message: string;
  field?: string;
  line?: number;
  issues?: LintIssue[];
  findings?: ScanFinding[];
}
export type PublishOutcome = { ok: true; result: PublishResult; lint: LintResult; scan: ScanResult; bundle: BundleCheck } | { ok: false; error: PublishError };

const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");

/** Lint + scan of agent.md and its bundle files, without writing anything (POST /v1/publish/lint). Bundle issues join `lint.issues`, code findings join `scan.findings`. */
export function checkAgent(md: string, meta: LintMeta = {}, files: InputFile[] = []): { lint: LintResult; scan: ScanResult; bundle: BundleCheck } {
  const lint = lintAgent(md, meta);
  if (!md.isWellFormed()) { lint.issues.push({ code: "bad_encoding", message: "agent.md has a lone surrogate (invalid Unicode); it cannot be stored as UTF-8", field: "agentMd" }); lint.ok = false; }
  const scan = scanAgent(md);
  if (!files.length) return { lint, scan, bundle: { issues: [], warnings: [], files: [] } };
  const fm = lint.parsed?.fm ?? {};
  const bundle = lintBundle(files, { name: typeof fm.name === "string" ? fm.name : undefined, skills: fmList(fm.skills), tools: lint.tools });
  const code = scanCode(files);
  const findings = [...scan.findings, ...code.findings];
  const issues = [...lint.issues, ...bundle.issues];
  return {
    lint: { ...lint, issues, ok: issues.length === 0 },
    scan: { verdict: findings.some((f) => f.severity === "block") ? "block" : findings.length ? "warn" : "pass", findings },
    bundle,
  };
}

/** Maps failed lint/scan results to the first refusal, or null when the file may be published. */
export function refusal(lint: LintResult, scan: ScanResult): PublishError | null {
  const first = lint.issues[0];
  if (first) return { status: 400, code: first.code, message: first.message, field: first.field, line: first.line, issues: lint.issues };
  const hit = scan.findings.find((f) => f.severity === "block");
  if (hit) return { status: 400, code: "scan_blocked", message: `${hit.rule} at ${hit.file ? `${hit.file}:` : "line "}${hit.line}: ${hit.message}`, line: hit.line, findings: scan.findings };
  return null;
}

/** Validates, signs and stores a new immutable version of `agent`. Throws only on infrastructure errors. */
export async function publishAgentVersion(db: Database, signer: Signer, agent: Agent, input: PublishInput, now = new Date()): Promise<PublishOutcome> {
  const fail = (status: number, code: string, message: string, field?: string): PublishOutcome => ({ ok: false, error: { status, code, message, field } });
  if (!SEMVER.test(input.version)) return fail(400, "bad_version", "version must be semver, e.g. 1.0.0", "version");

  const files = input.files ?? [];
  const { lint, scan, bundle } = checkAgent(input.agentMd, { license: agent.license, type: "worker", ...input.meta }, files);
  const refused = refusal(lint, scan);
  if (refused) return { ok: false, error: refused };

  const known = (db.query("SELECT version FROM agent_versions WHERE agent_id = ?").all(agent.id) as { version: string }[]).map((r) => r.version);
  if (known.includes(input.version)) return fail(409, "version_exists", `version ${input.version} already exists; versions are immutable`, "version");
  const newer = known.find((v) => !semverGreater(input.version, v));
  if (newer) return fail(409, "version_not_higher", `version must be higher than ${newer}`, "version");

  const reasons = [...lint.reviewReasons];
  if (isReservedName(agent.slug) || isReservedName(agent.title)) reasons.push("reserved-name");
  if (scan.verdict === "warn") reasons.push("scan-warn");

  const stored = bundle.files.length ? toStoredFiles(files) : [];
  // Code that runs on the user's machine is read before it is listed, even with review off; only staff skip it.
  // Content and mode both count: flipping a file to 0755 makes it code. SKILL.md steers the scripts, so changing it re-queues a version that has code.
  const key = (f: { sha256: string; mode: string }) => `${f.sha256}:${f.mode}`;
  const prev = new Map((previousVisibleFiles(db, agent.id) ?? []).map((f) => [f.path, key(f)]));
  const hasCode = stored.some((f) => isCodePath(f.path, f.mode));
  const codeChanged = stored.some((f) => (isCodePath(f.path, f.mode) || (hasCode && f.path === "SKILL.md")) && prev.get(f.path) !== key(f));
  const forceReviewReasons = codeChanged && !input.staff ? ["contains-code"] : [];

  const size = Buffer.byteLength(input.agentMd);
  const sha256 = sha256Hex(input.agentMd);
  const createdAt = iso(now);
  const manifest = await signer.signManifest({ id: `${agent.authorHandle}/${agent.slug}`, version: input.version, sha256, size, tools: lint.tools, createdAt, ...(stored.length ? { files: bundle.files } : {}) });
  const result = publishVersion(db, {
    agentId: agent.id, version: input.version, body: input.agentMd, sha256, size, tools: lint.tools,
    requires: { tools: lint.tools, mcpServers: [], models: [] }, changelog: input.changelog ?? "",
    scanResult: scan, lintResult: { quality: lint.quality, reviewReasons: lint.reviewReasons }, qualityScore: lint.quality,
    signature: manifest.signature, keyId: manifest.keyId, createdAt, reviewReasons: [...new Set(reasons)], requireReview: input.requireReview, files: stored, forceReviewReasons,
  });
  // Review off: Review-level findings do not queue; the author sees them in `reasons` and the moderation log keeps them.
  if (input.requireReview === false && reasons.length) {
    result.reasons = [...new Set([...result.reasons, ...reasons])];
    logModeration(db, { actorId: agent.authorId, action: "publish.flagged", targetKind: "version", targetId: result.version.id, reason: result.reasons.join(",") });
  }
  return { ok: true, result, lint, scan, bundle };
}
