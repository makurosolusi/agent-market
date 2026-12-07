import type { BundleFile } from "../../contract/contract.types.ts";
import { getAgent } from "@/lib/market.client.ts";
import { bundleListUrl } from "@/lib/bundle.text.ts";
import { useAsync } from "@/lib/use.async.ts";
import { BundleFiles, CodeWarning } from "@/components/bundle.files.tsx";

/** File list of one version through the staff route (a queued version is invisible to the public one); null when it has none. */
async function adminFiles(agent: string, version: string, signal: AbortSignal): Promise<BundleFile[] | null> {
  const url = bundleListUrl(agent, version, true);
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return ((await res.json()) as { files: BundleFile[] }).files;
}

/** Files of a queued version and a diff against the newest visible version before it; every body is read through the admin route. */
export function QueueCode({ agent, version }: { agent: string; version: string }) {
  const s = useAsync(async (signal) => {
    const vs = (await getAgent(agent, signal)).versions;
    const prev = vs.slice(vs.findIndex((v) => v.version === version) + 1).find((v) => v.files?.length); // not queued yet: -1 + 1 = the newest visible one
    return { files: await adminFiles(agent, version, signal), prev: prev && { version: prev.version, files: prev.files! } };
  }, `${agent}@${version}`);
  if (s.state === "loading") return <p role="status" className="text-muted-foreground">Loading files...</p>;
  if (s.state === "error") return <p role="alert" className="text-danger">{s.error.message}</p>;
  if (!s.data.files?.length) return <p className="text-muted-foreground">No files are listed for this version.</p>;
  return (
    <div className="space-y-2">
      <CodeWarning />
      <BundleFiles admin agentId={agent} version={version} files={s.data.files} previous={s.data.prev} />
    </div>
  );
}
