// test-only: an agent that lists a skill, plus helpers to publish bundles through the real service
import type { Database } from "bun:sqlite";
import { approveQueueItem, createAgent, listPending, type Agent } from "../src/db/index.ts";
import type { InputFile } from "../src/publish/bundle.lint.ts";
import { publishAgentVersion } from "../src/publish/publish.service.ts";
import type { Signer } from "../src/signing/key.store.ts";
import { generateKey, KEY_FILE_ENV, loadSigner } from "../src/signing/key.store.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { user } from "./db.fixture.ts";

export const AGENT_MD = `---
name: shooter
description: Use when you need a screenshot of a web page. Not for video.
tools: Read, Bash
skills: [shooter]
---
# Role
You take screenshots.
## Steps
Run the script and report the file.
`;

export const skillMd = (extra = "") => `---\nname: shooter\ndescription: Takes screenshots of pages.\n${extra}---\n# Steps\nRun scripts/shot.mjs.\n`;
export const SHOT_SCRIPT = "export const shot = (u) => u;\n";
export const bundle = (script = SHOT_SCRIPT): InputFile[] => [
  { path: "SKILL.md", content: skillMd(), mode: "0644" },
  { path: "scripts/shot.mjs", content: script, mode: "0755" },
];

export async function testSigner(): Promise<Signer> {
  const keyPath = join(mkdtempSync(join(tmpdir(), "bundle-test-")), "key.json");
  await generateKey(keyPath, "test-bundle");
  return loadSigner({ [KEY_FILE_ENV]: keyPath });
}

export function shooter(db: Database, handle = "alice"): Agent {
  return createAgent(db, { authorId: user(db, handle).id, slug: "shooter", title: "Shooter", summary: "Screenshots", category: "review", tags: ["web"], license: "MIT" });
}

/** Approves every queued version of the agent (the author acts as moderator). */
export const approveAll = (db: Database, a: Agent): void => {
  for (const q of listPending(db, { limit: 50 }).items) if (q.agentId === a.id) approveQueueItem(db, q.id, a.authorId);
};

export const publish = (db: Database, signer: Signer, a: Agent, version: string, files: InputFile[] | undefined, o: { staff?: boolean; requireReview?: boolean; md?: string } = {}) =>
  publishAgentVersion(db, signer, a, { agentMd: o.md ?? AGENT_MD, version, files, staff: o.staff, requireReview: o.requireReview ?? false });
