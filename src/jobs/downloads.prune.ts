import type { Database } from "bun:sqlite";
import { pruneDownloadSeen } from "../db/index.ts";

const DAY_MS = 86_400_000;

/** Runs pruneDownloadSeen now and then daily (privacy: dedupe rows live at most 30 days). Returns a stop function. */
export function startPruneJob(db: Database, intervalMs = DAY_MS): () => void {
  const run = () => {
    try {
      pruneDownloadSeen(db);
    } catch (e) {
      console.error(`jobs: pruneDownloadSeen failed: ${(e as Error).message}`);
    }
  };
  run();
  const t = setInterval(run, intervalMs);
  t.unref();
  return () => clearInterval(t);
}
