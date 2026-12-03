import { Icons } from "@/lib/icons.ts";
import { inputCls } from "@/components/builder.fields.tsx";
import { primaryBtn } from "@/components/builder.start.tsx";

/**
 * Sticky bar of an edit in progress: what changed in plain words, Discard, and Save changes. The release number stays folded away
 * (a patch bump is suggested) unless the author opens it.
 */
export function SaveBar({ lines, version, onVersion, versionError, problem, busy, onSave, onDiscard }: {
  lines: string[]; version: string; onVersion: (v: string) => void; versionError: string | null; problem: string | null; busy: boolean; onSave: () => void; onDiscard: () => void;
}) {
  const n = lines.length;
  return (
    <div role="region" aria-label="Unsaved changes" className="sticky bottom-3 z-10 rounded-xl border bg-card px-3 py-1.5 shadow-lg">
      <div className="flex items-center gap-x-3">
        <details className="min-w-0 flex-1 basis-40">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
            <Icons.info aria-hidden className="size-4 shrink-0" /><span className="truncate">{n === 0 ? "No changes yet" : <>{n} <span className="hidden sm:inline">unsaved </span>{n === 1 ? "change" : "changes"}</>} <span className="text-muted-foreground">· View</span></span>
          </summary>
          <div className="absolute inset-x-0 bottom-full mb-2 max-h-[60vh] space-y-3 overflow-y-auto rounded-xl border bg-card p-4 text-sm shadow-lg">
            {n > 0 && <ul className="list-disc space-y-0.5 pl-5">{lines.map((l) => <li key={l} className="break-words">{l}</li>)}</ul>}
            <label className="block text-muted-foreground">Release number (suggested, you can change it)
              <input value={version} onChange={(e) => onVersion(e.target.value)} aria-invalid={versionError !== null} className={`${inputCls} mt-1 max-w-40 font-mono`} />
            </label>
            {versionError && <p role="alert" className="text-danger">{versionError}</p>}
          </div>
        </details>
        {problem && <p role="alert" className="min-w-0 text-sm text-danger">{problem}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onDiscard} disabled={busy} className="inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium whitespace-nowrap hover:bg-surface-hover disabled:opacity-50">Discard</button>
          <button type="button" onClick={onSave} disabled={busy || n === 0} className={`${primaryBtn} whitespace-nowrap`}><Icons.save aria-hidden className="size-4" />{busy ? "Saving..." : "Save changes"}</button>
        </div>
      </div>
    </div>
  );
}
