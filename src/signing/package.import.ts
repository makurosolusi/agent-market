/**
 * Reads agent packages (`<dir>/<author>/<slug>/{agent.md,market.json}`) and signs a manifest for each.
 * Integration point: A1's version repository replaces `ManifestSink`; today the seed script writes JSON files.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../contract/contract.signature.ts";
import { MAX_AGENT_FILE_BYTES, type MarketJson, type SignedManifest } from "../contract/contract.types.ts";
import { parseMarketJson } from "../contract/contract.validate.ts";
import { agentTools } from "../publish/agent.parse.ts";
import type { Signer } from "./key.store.ts";

export interface ImportedAgent { market: MarketJson; agentMd: string; manifest: SignedManifest }
export type ManifestSink = (a: ImportedAgent) => Promise<void> | void;

/** `tools:` of the agent.md frontmatter, in order (parsed by the publish parser). */
export const frontmatterTools = agentTools;

/** Signs one package. Throws with the package id when market.json and agent.md disagree. */
export async function importPackage(dir: string, signer: Signer, now = new Date()): Promise<ImportedAgent> {
  const agentMd = await Bun.file(join(dir, "agent.md")).text();
  const market = parseMarketJson(JSON.parse(await Bun.file(join(dir, "market.json")).text()));
  const size = Buffer.byteLength(agentMd);
  if (size > MAX_AGENT_FILE_BYTES) throw new Error(`${market.id}: agent.md is ${size} bytes, max ${MAX_AGENT_FILE_BYTES}`);
  const tools = frontmatterTools(agentMd);
  if (JSON.stringify(tools) !== JSON.stringify(market.requires.tools)) throw new Error(`${market.id}: market.json requires.tools differs from agent.md frontmatter tools`);
  const manifest = await signer.signManifest({
    id: market.id, version: market.version, sha256: sha256Hex(agentMd), size, tools, createdAt: now.toISOString().replace(/\.\d+Z$/, "Z"),
  });
  return { market, agentMd, manifest };
}

/** Imports every `<author>/<slug>` under `root`, passing each signed result to `sink`. Returns the count. */
export async function importTree(root: string, signer: Signer, sink: ManifestSink, now = new Date()): Promise<number> {
  let n = 0;
  for (const author of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const slug of readdirSync(join(root, author.name), { withFileTypes: true }).filter((d) => d.isDirectory())) {
      await sink(await importPackage(join(root, author.name, slug.name), signer, now));
      n++;
    }
  }
  return n;
}
