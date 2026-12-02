/** /dev › Flags, assistant section: the build assistant's daily cap, decline limit and division-approval switch (src/dev/assistant.flags.ts). */
import { useState } from "react";
import { sendJson } from "@/lib/account.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { ErrorState } from "@/components/state.views.tsx";
import { BTN_PRIMARY, INPUT } from "@/pages/admin/staff.layout.tsx";
import { Badge, SkeletonRows, Switch, toast, toastError } from "@/pages/admin/console.ui.tsx";

export interface AssistantSettings { dailyMessagesPerUser: number; divisionBotsNeedApproval: boolean; declinesBeforeBlock: number }
export interface AssistantView { settings: AssistantSettings; defaults: AssistantSettings; overridden: (keyof AssistantSettings)[] }

const PATH = "/v1/dev/flags/assistant";
export const getAssistantSettings = () => sendJson<AssistantView>("GET", PATH).then((r) => r!);
export const saveAssistantSettings = (settings: Partial<AssistantSettings>) => sendJson<AssistantView>("PUT", PATH, { settings }).then((r) => r!);

const NUMBERS = [
  { key: "dailyMessagesPerUser", label: "AI messages per user per day", hint: "Every message a person sends to the build assistant counts once. Resets at 00:00 UTC.", min: 1, max: 10000 },
  { key: "declinesBeforeBlock", label: "Declines before the assistant pauses", hint: "After this many out-of-scope or harmful requests in a day, that person's assistant is paused until the next day.", min: 1, max: 100 },
] as const;

/** Editable assistant settings; Save sends only what changed. */
export function AssistantSettingsView({ view, onSave }: { view: AssistantView; onSave: (patch: Partial<AssistantSettings>) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const value = (k: (typeof NUMBERS)[number]["key"]) => draft[k] ?? String(view.settings[k]);
  const patch: Partial<AssistantSettings> = {};
  for (const n of NUMBERS) if (value(n.key) !== String(view.settings[n.key])) patch[n.key] = Number(value(n.key));
  return (
    <section aria-labelledby="assistant-settings" className="space-y-3">
      <h2 id="assistant-settings" className="text-sm font-semibold">Build assistant</h2>
      <ul className="divide-y rounded-xl border bg-card">
        {NUMBERS.map((n) => (
          <li key={n.key} className="space-y-1 p-4 text-sm">
            <label className="block font-medium" htmlFor={`as-${n.key}`}>{n.label} <span className="font-mono text-xs font-normal text-muted-foreground">assistant.{n.key}</span>
              {!view.overridden.includes(n.key) && <> <Badge>default</Badge></>}</label>
            <p className="text-muted-foreground">{n.hint}</p>
            <input id={`as-${n.key}`} type="number" inputMode="numeric" min={n.min} max={n.max} step={1} value={value(n.key)} onChange={(e) => setDraft({ ...draft, [n.key]: e.target.value })} className={`${INPUT} max-w-40`} />
            <p className="text-xs text-muted-foreground">Default {view.defaults[n.key]}; allowed {n.min} to {n.max}.</p>
          </li>
        ))}
        <li className="flex items-start gap-4 p-4 text-sm">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">Bots built in a division chat need approval <span className="font-mono text-xs font-normal text-muted-foreground">assistant.divisionBotsNeedApproval</span>
              {!view.overridden.includes("divisionBotsNeedApproval") && <> <Badge>default</Badge></>}</p>
            <p id="as-approval-hint" className="text-muted-foreground">Applies only while review before listing is on: a bot made inside a division chat must be approved before the division can publish.</p>
          </div>
          <Switch on={view.settings.divisionBotsNeedApproval} label="Bots built in a division chat need approval" describedBy="as-approval-hint" onChange={() => onSave({ divisionBotsNeedApproval: !view.settings.divisionBotsNeedApproval })} />
        </li>
      </ul>
      <button type="button" className={BTN_PRIMARY} disabled={!Object.keys(patch).length} onClick={() => onSave(patch)}>Save assistant settings</button>
    </section>
  );
}

export function AssistantSettingsSection() {
  const [n, setN] = useState(0);
  const view = useAsync(() => getAssistantSettings(), "assistant-settings", n);
  const save = (patch: Partial<AssistantSettings>) => saveAssistantSettings(patch).then(() => { toast("Assistant settings saved."); setN((x) => x + 1); }, toastError);
  if (view.state === "loading") return <SkeletonRows rows={3} label="Loading assistant settings" />;
  if (view.state === "error") return <ErrorState message={view.error.message} onRetry={() => setN((x) => x + 1)} />;
  return <AssistantSettingsView key={n} view={view.data} onSave={(p) => void save(p)} />;
}
