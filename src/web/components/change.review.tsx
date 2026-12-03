import { useState } from "react";
import type { ChatItem } from "@/lib/assistant.state.ts";
import { fieldText, FIELD_LABEL } from "@/lib/assistant.fields.ts";
import { BUMP_HINT, BUMPS, bumpVersion, changesOf, type Bump } from "@/lib/builder.edit.ts";
import { diffStats, foldDiff, lineDiff } from "@/lib/line.diff.ts";
import { Icons } from "@/lib/icons.ts";
import { plainFinding } from "@/components/draft.card.tsx";
import { btn, ghostBtn, primaryBtn } from "@/components/builder.start.tsx";
import { cn } from "@/lib/cn.ts";

type Proposal = Extract<ChatItem, { kind: "proposal" }>;
const CHANGELOG_MAX = 2000;
const SIGN = { add: "+", del: "−", same: " " } as const;
const WORD = { add: "Added: ", del: "Removed: ", same: "" } as const;

/** Instruction lines before and after: changed lines marked with + / − (and a screen-reader word), long unchanged runs folded. */
export function InstructionDiff({ before, after }: { before: string; after: string }) {
  const d = lineDiff(before, after);
  const { added, removed } = diffStats(d);
  return (
    <div>
      <p className="text-xs text-muted-foreground">{added} line{added === 1 ? "" : "s"} added, {removed} removed</p>
      <pre className="mt-1 max-h-72 overflow-auto rounded-lg border bg-background font-mono text-xs">
        {foldDiff(d).map((l, i) => "skipped" in l
          ? <span key={i} className="block bg-muted px-2 py-0.5 text-muted-foreground">… {l.skipped} unchanged line{l.skipped === 1 ? "" : "s"}</span>
          : <span key={i} className={cn("block whitespace-pre-wrap break-words px-2", l.kind === "add" && "bg-ok-bg text-ok", l.kind === "del" && "bg-danger-bg text-danger")}>
              <span aria-hidden>{SIGN[l.kind]} </span><span className="sr-only">{WORD[l.kind]}</span>{l.text || " "}
            </span>)}
      </pre>
    </div>
  );
}

/**
 * An edit proposal: what changes field by field (before → after), the instruction diff, the version it would publish,
 * and Accept / Reject / Change something. Accepting saves; nothing is saved before.
 */
export function ChangeReview({ item, current, saving, error, onAccept, onReject, onChange }: {
  item: Proposal; current: string; saving: boolean; error: string | null;
  onAccept: (bump: Bump, note: string) => void; onReject: () => void; onChange: () => void;
}) {
  const [bump, setBump] = useState<Bump>(item.bump);
  const [note, setNote] = useState(item.changelog);
  const change = changesOf(item.before, item.form);
  const next = bumpVersion(current, bump);
  const blocking = item.findings.filter((f) => f.blocking).length + (change.version && !note.trim() ? 1 : 0);
  const keys = item.changed.filter((k) => k !== "prompt");
  const pending = item.status === "pending";
  return (
    <article aria-label="Proposed change" className="space-y-3 rounded-xl border bg-card p-3 text-sm">
      <header>
        <p className="flex items-center gap-2 font-medium"><Icons.edit aria-hidden className="size-4" />Proposed change{!pending && <span className="text-muted-foreground">· {item.status === "accepted" ? "Accepted" : "Rejected"}</span>}</p>
        {item.summary && <p className="mt-1 text-muted-foreground">{item.summary}</p>}
      </header>
      {pending && (
        <>
          {keys.map((k) => (
            <div key={k} className="grid gap-1 sm:grid-cols-2">
              <p className="sm:col-span-2 text-xs font-medium text-muted-foreground">{FIELD_LABEL[k] ?? k}</p>
              <p className="rounded-md bg-danger-bg p-2 text-danger"><span className="font-medium">Before: </span>{fieldText(item.before, k)}</p>
              <p className="rounded-md bg-ok-bg p-2 text-ok"><span className="font-medium">After: </span>{fieldText(item.form, k)}</p>
            </div>
          ))}
          {item.changed.includes("prompt") && <div><p className="mb-1 text-xs font-medium text-muted-foreground">{FIELD_LABEL.prompt}</p><InstructionDiff before={item.before.prompt} after={item.form.prompt} /></div>}
          {item.findings.length > 0 && (
            <ul className="space-y-1">{item.findings.map((f, i) => <li key={i} className={cn("rounded-md px-2 py-1", f.blocking ? "bg-danger-bg text-danger" : "bg-warn-bg text-warn")}><span className="font-medium">{f.blocking ? "Must fix: " : "Worth a look: "}</span>{plainFinding(f)}</li>)}</ul>
          )}
          {change.version && (
            <div className="space-y-2 rounded-lg border p-2">
              <p className="font-medium">This publishes version {next} <span className="font-normal text-muted-foreground">(now {current}).</span></p>
              <fieldset><legend className="sr-only">Kind of change</legend>
                <div className="flex flex-wrap gap-2">{BUMPS.map((b) => (
                  <label key={b} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 has-[:checked]:border-ring has-[:checked]:bg-muted">
                    <input type="radio" name={`bump-${item.id}`} checked={bump === b} onChange={() => setBump(b)} /><span className="capitalize">{b}</span><span className="text-xs text-muted-foreground">{BUMP_HINT[b]}</span>
                  </label>))}</div>
              </fieldset>
              <label className="block text-xs font-medium text-muted-foreground">What changed
                <input value={note} maxLength={CHANGELOG_MAX} onChange={(e) => setNote(e.target.value)} className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal text-foreground" />
              </label>
            </div>
          )}
          {!change.listing && !change.version && <p className="text-muted-foreground">This makes no change to the saved bot.</p>}
          {error && <p role="alert" className="rounded-md bg-danger-bg p-2 text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saving || blocking > 0 || (!change.listing && !change.version)} onClick={() => onAccept(bump, note)} className={primaryBtn}>
              <Icons.check aria-hidden className="size-4" />{saving ? "Saving…" : blocking ? `Fix ${blocking} to accept` : change.version ? `Accept and publish ${next}` : "Accept and save"}
            </button>
            <button type="button" disabled={saving} onClick={onReject} className={ghostBtn}>Reject</button>
            <button type="button" disabled={saving} onClick={onChange} className={cn(btn, "underline")}>Change something</button>
          </div>
        </>
      )}
    </article>
  );
}
