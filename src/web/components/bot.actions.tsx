import { useState } from "react";
import { archiveBot, DELETED_TEXT, deleteBot, setFlash, unarchiveBot } from "@/pages/profile/profile.client.ts";
import { Icons } from "@/lib/icons.ts";
import { agentHref, navigate } from "@/lib/path.route.ts";

const BTN = "inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover";

/** Edit (to the builder), Archive/Unarchive, View and Delete (slug typed to confirm) for one bot `id` ("author/slug"). */
export function BotActions({ id, archived, onChanged, hideView = false }: { id: string; archived: boolean; onChanged: () => void; hideView?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const slug = id.split("/")[1] ?? "";
  const run = (p: Promise<unknown>) => p.then(() => { setErr(null); setConfirming(false); setTyped(""); onChanged(); }, (e: Error) => setErr(e.message));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <a href={`/build/${id}`} className={BTN}><Icons.edit aria-hidden className="size-4" />Edit</a>
        <button type="button" className={BTN} onClick={() => run(archived ? unarchiveBot(id) : archiveBot(id))}>{archived ? <Icons.unarchive aria-hidden className="size-4" /> : <Icons.archive aria-hidden className="size-4" />}{archived ? "Unarchive" : "Archive"}</button>
        {!hideView && <a href={agentHref(id)} className={BTN}><Icons.view aria-hidden className="size-4" />View</a>}
        <button type="button" className={`${BTN} text-destructive`} onClick={() => setConfirming(true)}><Icons.delete aria-hidden className="size-4" />Delete</button>
      </div>
      {confirming && (
        <form className="space-y-2 rounded-md border p-3 text-sm" onKeyDown={(e) => { if (e.key === "Escape") { setConfirming(false); setTyped(""); } }}
          onSubmit={(e) => { e.preventDefault(); if (typed === slug) deleteBot(id, typed).then(() => { setFlash(DELETED_TEXT); navigate("/profile/bots"); }, (x: Error) => setErr(x.message)); }}>
          <label className="block font-medium">Type <code className="font-mono">{slug}</code> to delete this bot. Hired copies are flagged as deleted; an admin can restore it for 30 days.
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 font-mono" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={typed !== slug} className={`${BTN} text-destructive disabled:opacity-50`}><Icons.delete aria-hidden className="size-4" />Delete forever</button>
            <button type="button" className="min-h-11 px-4" onClick={() => { setConfirming(false); setTyped(""); }}>Cancel</button>
          </div>
        </form>
      )}
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
    </div>
  );
}
