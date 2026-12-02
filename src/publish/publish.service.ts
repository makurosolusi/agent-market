/** Publish pipeline: lint -> scan -> semver check -> sign -> publishVersion (D10 queue inside). No HTTP here. */
import type { Database } from "bun:sqlite";
import { sha256Hex } from "../contract/contract.signature.ts";
import { SEMVER } from "../contract/contract.check.ts";
import type { Agent, PublishResult } from "../db/index.ts";
import { logModeration, publishVersion } from "../db/index.ts";
import type { Signer } from "../signing/key.store.ts";
import { isReservedName, lintAgent, semverGreater, type LintIssue, type LintMeta, type LintResult } from "./agent.lint.ts";
import { scanAgent, type ScanFinding, type ScanResult } from "./agent.scan.ts";

export interface PublishInput { agentMd: string; version: string; changelog?: string; meta?: LintMeta; /** false = list at once (review off, or the author is staff). Default true. */ requireReview?: boolean }
export interface PublishError {
  status: number;
  code: string;
  message: string;
  field?: string;
  line?: number;
  issues?: LintIssue[];
  findings?: ScanFinding[];
}
export type PublishOutcome = { ok: true; result: PublishResult; lint: LintResult; scan: ScanResult } | { ok: false; error: PublishError };

const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");

/** Lint + scan without writing anything (POST /v1/publish/lint). */
export function checkAgent(md: string, meta: LintMeta = {}): { lint: LintResult; scan: ScanResult } {
  return { lint: lintAgent(md, meta), scan: scanAgent(md) };
}

/** Maps failed lint/scan results to the first refusal, or null when the file may be published. */
export function refusal(lint: LintResult, scan: ScanResult): PublishError | null {
  const first = lint.issues[0];
  if (first) return { status: 400, code: first.code, message: first.message, field: first.field, line: first.line, issues: lint.issues };
  const hit = scan.findings.find((f) => f.severity === "block");
  if (hit) return { status: 400, code: "scan_blocked", message: `${hit.rule} on line ${hit.line}: ${hit.message}`, line: hit.line, findings: scan.findings };
  return null;
}

/** Validates, signs and stores a new immutable version of `agent`. Throws only on infrastructure errors. */
export async function publishAgentVersion(db: Database, signer: Signer, agent: Agent, input: PublishInput, now = new Date()): Promise<PublishOutcome> {
  const fail = (status: number, code: string, message: string, field?: string): PublishOutcome => ({ ok: false, error: { status, code, message, field } });
  if (!SEMVER.test(input.version)) return fail(400, "bad_version", "version must be semver, e.g. 1.0.0", "version");

  const { lint, scan } = checkAgent(input.agentMd, { license: agent.license, type: "worker", ...input.meta });
  const refused = refusal(lint, scan);
  if (refused) return { ok: false, error: refused };

  const known = (db.query("SELECT version FROM agent_versions WHERE agent_id = ?").all(agent.id) as { version: string }[]).map((r) => r.version);
  if (known.includes(input.version)) return fail(409, "version_exists", `version ${input.version} already exists; versions are immutable`, "version");
  const newer = known.find((v) => !semverGreater(input.version, v));
  if (newer) return fail(409, "version_not_higher", `version must be higher than ${newer}`, "version");

  const reasons = [...lint.reviewReasons];
  if (isReservedName(agent.slug) || isReservedName(agent.title)) reasons.push("reserved-name");
  if (scan.verdict === "warn") reasons.push("scan-warn");

  const size = Buffer.byteLength(input.agentMd);
  const sha256 = sha256Hex(input.agentMd);
  const createdAt = iso(now);
  const manifest = await signer.signManifest({ id: `${agent.authorHandle}/${agent.slug}`, version: input.version, sha256, size, tools: lint.tools, createdAt });
  const result = publishVersion(db, {
    agentId: agent.id, version: input.version, body: input.agentMd, sha256, size, tools: lint.tools,
    requires: { tools: lint.tools, mcpServers: [], models: [] }, changelog: input.changelog ?? "",
    scanResult: scan, lintResult: { quality: lint.quality, reviewReasons: lint.reviewReasons }, qualityScore: lint.quality,
    signature: manifest.signature, keyId: manifest.keyId, createdAt, reviewReasons: [...new Set(reasons)], requireReview: input.requireReview,
  });
  // Review off: Review-level findings do not queue; the author sees them in `reasons` and the moderation log keeps them.
  if (input.requireReview === false && reasons.length) {
    result.reasons = [...new Set(reasons)];
    logModeration(db, { actorId: agent.authorId, action: "publish.flagged", targetKind: "version", targetId: result.version.id, reason: result.reasons.join(",") });
  }
  return { ok: true, result, lint, scan };
}
