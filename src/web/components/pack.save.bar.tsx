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
    <div role="region" aria-label="Unsaved changes" className="sticky bottom-0 z-10 -mx-4 border-t bg-card/95 px-4 py-3 shadow-[0_-4px_12px_rgb(0_0_0/0.06)] backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <details className="min-w-0 flex-1 basis-56">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
            <Icons.info aria-hidden className="size-4 shrink-0" />{n === 0 ? "No changes yet" : `${n} unsaved ${n === 1 ? "change" : "changes"}`}
          </summary>
          <div className="space-y-3 pb-2 text-sm">
            {n > 0 && <ul className="list-disc space-y-0.5 pl-5">{lines.map((l) => <li key={l} className="break-words">{l}</li>)}</ul>}
            <label className="block text-muted-foreground">Release number (suggested, you can change it)
              <input value={version} onChange={(e) => onVersion(e.target.value)} aria-invalid={versionError !== null} className={`${inputCls} mt-1 max-w-40 font-mono`} />
            </label>
            {versionError && <p role="alert" className="text-danger">{versionError}</p>}
          </div>
        </details>
        {problem && <p role="alert" className="min-w-0 basis-full text-sm text-danger sm:basis-auto">{problem}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onDiscard} disabled={busy} className="inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium hover:bg-surface-hover disabled:opacity-50">Discard</button>
          <button type="button" onClick={onSave} disabled={busy || n === 0} className={primaryBtn}><Icons.save aria-hidden className="size-4" />{busy ? "Saving..." : "Save changes"}</button>
        </div>
      </div>
    </div>
  );
}
