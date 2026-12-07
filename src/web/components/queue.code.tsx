import { getAgent } from "@/lib/market.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { BundleFiles, CodeWarning } from "@/components/bundle.files.tsx";

/** Files of a queued version (and a diff against the version before it), loaded from the agent's public detail. */
export function QueueCode({ agent, version }: { agent: string; version: string }) {
  const s = useAsync((signal) => getAgent(agent, signal), `${agent}@${version}`);
  if (s.state === "loading") return <p role="status" className="text-muted-foreground">Loading files...</p>;
  if (s.state === "error") return <p role="alert" className="text-danger">{s.error.message}</p>;
  const vs = s.data.versions, i = vs.findIndex((v) => v.version === version);
  const files = vs[i]?.files;
  if (!files?.length) return <p className="text-muted-foreground">No files are listed for this version.</p>;
  const prev = vs.slice(i + 1).find((v) => v.files?.length);
  return (
    <div className="space-y-2">
      <CodeWarning />
      <BundleFiles agentId={agent} version={version} files={files} previous={prev?.files && { version: prev.version, files: prev.files }} />
    </div>
  );
}
