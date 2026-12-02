import type { VersionEntry } from "../../contract/contract.types.ts";
import { byteSize, shortDate } from "@/lib/format.ts";

/** Version history, newest first; a yanked version shows its reason. */
export function VersionList({ versions }: { versions: VersionEntry[] }) {
  return (
    <ol className="divide-y rounded-xl border bg-card">
      {versions.map((v) => (
        <li key={v.version} className="p-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono font-medium">v{v.version}</span>
            <span className="text-muted-foreground">{shortDate(v.createdAt)} · {byteSize(v.size)}</span>
            {v.yanked && <span className="rounded-sm bg-danger-bg px-2 py-0.5 text-xs text-danger">Yanked {shortDate(v.yanked.at)}: {v.yanked.reason}</span>}
          </div>
          {v.changelog && <p className="mt-1 whitespace-pre-wrap">{v.changelog}</p>}
        </li>
      ))}
    </ol>
  );
}
