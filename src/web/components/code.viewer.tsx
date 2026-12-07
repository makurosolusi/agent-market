import { useAsync } from "@/lib/use.async.ts";
import { fetchBundleText, lineDiff, type DiffLine } from "@/lib/bundle.text.ts";
import { cn } from "@/lib/cn.ts";

const BOX = "max-h-96 overflow-auto rounded-md border bg-muted/40 font-mono text-xs leading-5 focus-visible:outline-2 focus-visible:outline-offset-2";

/** Read-only numbered lines. Content is rendered as React text, so markup in a file is shown, never run. */
export function CodeLines({ text, label }: { text: string; label: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  return (
    <div role="region" aria-label={label} tabIndex={0} className={BOX}>
      <ol className="min-w-max py-1">
        {lines.map((l, i) => (
          <li key={i} className="flex">
            <span aria-hidden className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none">{i + 1}</span>
            <code className="pr-3 whitespace-pre">{l || " "}</code>
          </li>
        ))}
      </ol>
    </div>
  );
}

const MARK = { add: "+", del: "-", same: " " } as const;
const WORD = { add: "added", del: "removed", same: "" } as const;
const TONE = { add: "bg-ok-bg text-ok", del: "bg-danger-bg text-danger", same: "" } as const;

/** Unified-style diff lines: the sign is written as text, so colour is never the only cue. */
export function DiffLines({ lines, label }: { lines: DiffLine[]; label: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={BOX}>
      <ol className="min-w-max py-1">
        {lines.map((l, i) => (
          <li key={i} className={cn("flex", TONE[l.kind])}>
            <span aria-hidden className="w-6 shrink-0 text-center select-none">{MARK[l.kind]}</span>
            {l.kind !== "same" && <span className="sr-only">{WORD[l.kind]}: </span>}
            <code className="pr-3 whitespace-pre">{l.text || " "}</code>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Loads one file from `url` when mounted and shows it as read-only code. */
export function CodeViewer({ url, path }: { url: string; path: string }) {
  const s = useAsync((signal) => fetchBundleText(url, signal), url);
  if (s.state === "loading") return <p role="status" className="text-sm text-muted-foreground">Loading {path}...</p>;
  if (s.state === "error") return <p role="alert" className="text-sm text-danger">{s.error.message}</p>;
  return <CodeLines text={s.data} label={`Contents of ${path}`} />;
}

/** Loads the old and the new file and shows what changed between them. */
export function DiffViewer({ oldUrl, newUrl, path }: { oldUrl: string; newUrl: string; path: string }) {
  const s = useAsync(async (signal) => lineDiff(await fetchBundleText(oldUrl, signal), await fetchBundleText(newUrl, signal)), `${oldUrl}|${newUrl}`);
  if (s.state === "loading") return <p role="status" className="text-sm text-muted-foreground">Loading changes to {path}...</p>;
  if (s.state === "error") return <p role="alert" className="text-sm text-danger">{s.error.message}</p>;
  return <DiffLines lines={s.data} label={`Changes to ${path}`} />;
}
