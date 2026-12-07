import type { BundleFile } from "../../contract/contract.types.ts";

/** First claude-manager release that installs Agent Skill bundles; older clients refuse them as a bad signature. */
export const BUNDLE_MIN_CLIENT_VERSION = "3.15.0";

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** Longest product of line counts we diff cell by cell; beyond it the middle is shown as a plain replace. */
const MAX_CELLS = 4_000_000;

/** URL of one bundle file (`path` may contain slashes; each segment is encoded). `admin` reads through the staff route, which also serves queued versions. */
export function bundleFileUrl(agentId: string, version: string, path: string, admin = false): string {
  return `${bundleListUrl(agentId, version, admin)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** URL of one version's file list and the base of its file URLs. */
export function bundleListUrl(agentId: string, version: string, admin = false): string {
  return `/v1/${admin ? "admin/" : ""}agents/${agentId}/versions/${encodeURIComponent(version)}/files`;
}

/** Fetches one file as text; throws with the operation and status on failure. */
export async function fetchBundleText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.text();
}

/** Line diff by longest common subsequence, after trimming the shared head and tail. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n"), b = after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  const out: DiffLine[] = a.slice(0, head).map((text) => ({ kind: "same", text }));
  if ((x.length + 1) * (y.length + 1) > MAX_CELLS) {
    // ponytail: huge middles skip the LCS and show as replaced; swap in Myers if that ever matters (files cap at 1 MB).
    out.push(...x.map((text): DiffLine => ({ kind: "del", text })), ...y.map((text): DiffLine => ({ kind: "add", text })));
  } else {
    const w = y.length + 1;
    const t = new Uint32Array((x.length + 1) * w); // t[i*w+j] = LCS length of x[i..], y[j..]
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    }
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ kind: "same", text: x[i]! }); i++; j++; }
      else if (j < y.length && (i === x.length || t[i * w + j + 1]! >= t[(i + 1) * w + j]!)) out.push({ kind: "add", text: y[j++]! });
      else out.push({ kind: "del", text: x[i++]! });
    }
  }
  return out.concat(a.slice(a.length - tail).map((text): DiffLine => ({ kind: "same", text })));
}

export type FileChange = "new" | "changed" | "same";

/** How `file` differs from the same path in `previous`; with no previous files nothing is flagged. */
export function changeOf(file: BundleFile, previous: BundleFile[] | undefined): FileChange {
  if (!previous?.length) return "same";
  const old = previous.find((p) => p.path === file.path);
  return !old ? "new" : old.sha256 === file.sha256 ? "same" : "changed";
}
