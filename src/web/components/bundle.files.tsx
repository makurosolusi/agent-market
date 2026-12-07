import { useState } from "react";
import { FileCode, TriangleAlert } from "lucide-react";
import type { BundleFile } from "../../contract/contract.types.ts";
import { byteSize } from "@/lib/format.ts";
import { BUNDLE_MIN_CLIENT_VERSION, bundleFileUrl, changeOf, type FileChange } from "@/lib/bundle.text.ts";
import { CodeViewer, DiffViewer } from "@/components/code.viewer.tsx";
import { cn } from "@/lib/cn.ts";

/** Warning that the bundle carries code the user's machine will run. A dot and words, never colour alone. */
export function CodeWarning() {
  return (
    <p role="note" className="inline-flex items-center gap-2 rounded-md bg-danger-bg px-3 py-1.5 text-sm font-medium text-danger">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />
      <TriangleAlert aria-hidden className="size-4 shrink-0" />Contains code that runs on your machine
    </p>
  );
}

/** Small "Code" chip for market cards. */
export function CodeChip() {
  return <span className="inline-flex items-center gap-1 rounded-sm bg-danger-bg px-2 py-0.5 font-medium text-danger" title="Contains code that runs on your machine"><FileCode aria-hidden className="size-3.5" />Code<span className="sr-only"> (runs on your machine)</span></span>;
}

const CHANGE_WORD: Record<FileChange, string> = { new: "new", changed: "changed", same: "" };

/** Files of one version as a path tree (`admin`: read bodies through the staff route, for queued versions); selecting a file opens it in the viewer (and its diff when `previous` has an older copy). */
export function BundleFiles({ agentId, version, files, previous, admin }: { agentId: string; version: string; files: BundleFile[]; previous?: { version: string; files: BundleFile[] }; admin?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const shown = open ? sorted.find((f) => f.path === open) : undefined;
  const canDiff = shown && previous && changeOf(shown, previous.files) === "changed";
  let lastDir = "";
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Needs claude-manager {BUNDLE_MIN_CLIENT_VERSION} or newer</p>
      <ul className="divide-y rounded-xl border bg-card text-sm">
        {sorted.map((f) => {
          const slash = f.path.lastIndexOf("/"), dir = f.path.slice(0, slash + 1), ch = changeOf(f, previous?.files);
          const header = dir !== lastDir && dir;
          lastDir = dir;
          return (
            <li key={f.path}>
              {header && <p className="bg-muted/50 px-3 py-1 font-mono text-xs text-muted-foreground">{dir}</p>}
              <button type="button" aria-expanded={open === f.path} onClick={() => { setOpen(open === f.path ? null : f.path); setDiff(false); }}
                className={cn("flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-left hover:bg-surface-hover", dir && "pl-6")}>
                <FileCode aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0 font-mono break-all">{f.path.slice(slash + 1)}</span>
                {f.mode === "0755" && <span className="rounded-sm bg-warn-bg px-1.5 text-xs text-warn" title="Executable (mode 0755)">executable</span>}
                {ch !== "same" && <span className="rounded-sm bg-muted px-1.5 text-xs">{CHANGE_WORD[ch]}</span>}
                <span className="ml-auto flex gap-3 text-xs text-muted-foreground"><span>{byteSize(f.size)}</span><span className="font-mono" title={f.sha256}>{f.sha256.slice(0, 8)}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown && (
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-3 text-sm"><span className="font-mono break-all">{shown.path}</span>
            {canDiff && <button type="button" className="min-h-11 rounded-md border px-3 hover:bg-surface-hover" onClick={() => setDiff(!diff)}>{diff ? "Show file" : `Show changes since v${previous.version}`}</button>}
          </p>
          {diff && canDiff
            ? <DiffViewer oldUrl={bundleFileUrl(agentId, previous.version, shown.path, admin)} newUrl={bundleFileUrl(agentId, version, shown.path, admin)} path={shown.path} />
            : <CodeViewer url={bundleFileUrl(agentId, version, shown.path, admin)} path={shown.path} />}
        </div>
      )}
    </div>
  );
}
