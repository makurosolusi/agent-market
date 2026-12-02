import { useState, type FormEvent } from "react";
import type { Me } from "@/lib/account.client.ts";
import { UserAvatar } from "@/components/account.menu.tsx";
import { patchMe } from "./profile.client.ts";

const INPUT = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3";
const BTN = "min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60";

/** One editable field that saves on submit and reports success or the API's message in an aria-live line. */
function EditField({ label, value, max, disabled, hint, onSave }: { label: string; value: string; max: number; disabled?: boolean; hint: string; onSave: (v: string) => Promise<void> }) {
  const [v, setV] = useState(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const hintId = `${label.toLowerCase().replace(/\W+/g, "-")}-hint`;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    onSave(v.trim()).then(() => setMsg({ ok: true, text: "Saved" }), (err: Error) => setMsg({ ok: false, text: err.message })).finally(() => setBusy(false));
  };
  return (
    <form onSubmit={submit} className="space-y-1">
      <label className="block text-sm font-medium">{label}
        <input value={v} onChange={(e) => { setV(e.target.value); setMsg(null); }} maxLength={max} required disabled={disabled} aria-describedby={hintId} className={INPUT} />
      </label>
      <p id={hintId} className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={disabled || busy || v.trim() === value} className={BTN}>{busy ? "Saving…" : "Save"}</button>
        <p role="status" aria-live="polite" className={msg && !msg.ok ? "text-sm text-danger" : "text-sm text-muted-foreground"}>{msg?.text}</p>
      </div>
    </form>
  );
}

/** Avatar, display name, handle (frozen after the first published version) and the private email. */
export function OverviewTab({ me, onChange }: { me: Me; onChange: (m: Me) => void }) {
  const save = async (patch: Parameters<typeof patchMe>[0]): Promise<void> => { onChange((await patchMe(patch))!); };
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <UserAvatar me={me} size={72} />
        <div className="min-w-0">
          <p className="text-lg font-semibold break-words">{me.displayName}</p>
          <p className="text-sm text-muted-foreground break-all">@{me.handle}</p>
        </div>
      </div>
      <div className="max-w-md space-y-6">
        <EditField label="Display name" value={me.displayName} max={80} hint="Shown next to your reviews and comments." onSave={(v) => save({ displayName: v })} />
        <EditField label="Handle" value={me.handle} max={39} disabled={me.handleLocked}
          hint={me.handleLocked ? "Your handle is part of your published bot ids, so it can no longer change." : "Letters, digits and hyphens. You can change it until you publish your first version."}
          onSave={(v) => save({ handle: v })} />
        <div>
          <p className="text-sm font-medium">Email</p>
          <p className="mt-1 min-h-11 break-all rounded-md border bg-muted px-3 py-2.5 text-sm">{me.email ?? "No email on this account"}</p>
          <p className="mt-1 text-xs text-muted-foreground">Private: only you and the market's admins can see it.</p>
        </div>
      </div>
    </div>
  );
}
