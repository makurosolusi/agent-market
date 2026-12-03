/** /dev › Flags: switches with descriptions; risky changes ask for confirmation and take an audit note. */
import { useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { ErrorState } from "@/components/state.views.tsx";
import { getFlags, setFlag, type Flag } from "@/pages/admin/staff.client.ts";
import { ConfirmDialog, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { ConsoleShell } from "@/pages/admin/console.shell.tsx";
import { AssistantSettingsSection } from "./assistant.settings.tsx";
import { Badge, SkeletonRows, Switch, toast, toastError } from "@/pages/admin/console.ui.tsx";

export const FLAG_TEXT: Record<string, [string, string]> = {
  MAINTENANCE: ["Maintenance mode", "Pauses every change (publishing, reviews, settings) for everyone but super admins. Browsing and downloads keep working."],
  GITHUB_LOGIN: ["GitHub sign-in", "Offers “Sign in with GitHub” when a GitHub OAuth app is configured."],
  REQUIRE_REVIEW: ["Require review before bots are listed", "Off (default): every publish is listed at once; only blocked content is refused. On: new authors' first 3 publishes and flagged ones wait for a moderator. Admins are never queued."],
  LOCAL_LOGIN: ["Password sign-in", "Break-glass local accounts. Unset, it is on only while local password accounts exist."],
};

/** What a change would risk, or null when it is safe to apply at once. */
export function flagRisk(key: string, next: boolean): string | null {
  if (key === "MAINTENANCE" && next) return "Everyone but super admins is blocked from making changes until you turn it off.";
  if (key === "REQUIRE_REVIEW" && !next) return "Bots waiting only for review are published now.";
  if (key === "LOCAL_LOGIN" && !next) return "Local password accounts can no longer sign in. Make sure you can sign in another way.";
  if (key === "GITHUB_LOGIN" && !next) return "People who only sign in with GitHub are locked out until it is back on.";
  return null;
}

/** The confirm dialog for a risky flag change, with an optional audit note. */
export function flagConfirm(f: Flag, run: (note: string) => void): ConfirmSpec | null {
  const risk = flagRisk(f.key, !f.on);
  if (!risk) return null;
  const label = FLAG_TEXT[f.key]?.[0] ?? f.key;
  return { title: `Turn ${label.toLowerCase()} ${f.on ? "off" : "on"}?`, body: risk, confirmLabel: f.on ? "Turn off" : "Turn on", danger: true, reason: "optional", reasonLabel: "Audit note", onConfirm: (note) => run(note) };
}

/** Feature flags as switches; env-pinned flags are read-only. */
export function FlagsView({ flags, onToggle }: { flags: Flag[]; onToggle: (f: Flag) => void }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {flags.map((f) => {
        const [label, hint] = FLAG_TEXT[f.key] ?? [f.key, ""];
        return (
          <li key={f.key} className="flex items-start gap-4 p-4 text-sm">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">{label}<span className="font-mono text-xs font-normal text-muted-foreground">{f.key}</span>
                {f.fromEnv && <Badge tone="brand">env</Badge>}{f.isDefault && <Badge>default</Badge>}{flagRisk(f.key, !f.on) && <Badge tone="warn">confirm</Badge>}</p>
              <p id={`flag-${f.key}`} className="text-muted-foreground">{hint}</p>
              {f.fromEnv && <p className="text-xs text-muted-foreground">Set by the {f.key} environment variable.</p>}
              {f.isDefault && <p className="text-xs text-muted-foreground">Not set; using the default.</p>}
            </div>
            <Switch on={f.on} label={label} describedBy={`flag-${f.key}`} disabled={f.fromEnv} onChange={() => onToggle(f)} />
          </li>
        );
      })}
    </ul>
  );
}

export function FlagsPage({ me }: { me: Me | null }) {
  const [n, setN] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const flags = useAsync(() => getFlags(), "flags", n);
  const apply = (f: Flag, note = "") => setFlag(f.key, !f.on, note || undefined).then((r) => {
    toast(`${FLAG_TEXT[f.key]?.[0] ?? f.key} is ${f.on ? "off" : "on"}.${r.approved ? ` ${r.approved} waiting bot${r.approved === 1 ? " was" : "s were"} published.` : ""}`);
    setN((x) => x + 1);
  }, toastError);
  const toggle = (f: Flag) => { const c = flagConfirm(f, (note) => apply(f, note)); if (c) setConfirm(c); else void apply(f); };
  return (
    <ConsoleShell me={me} current="/dev/flags">
      {flags.state === "loading" && <SkeletonRows rows={4} label="Loading flags" />}
      {flags.state === "error" && <ErrorState message={flags.error.message} onRetry={() => setN((x) => x + 1)} />}
      {flags.state === "ready" && <>
        {flags.data.items.find((f) => f.key === "MAINTENANCE")?.on && <p role="status" className="flex gap-2 rounded-xl border bg-warn-bg p-3 text-sm text-warn"><Icons.warning aria-hidden className="mt-0.5 size-4 shrink-0" />Maintenance mode is on: only super admins can make changes.</p>}
        <FlagsView flags={flags.data.items} onToggle={toggle} />
        <AssistantSettingsSection />
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icons.info aria-hidden className="size-3.5" />Every change is recorded in the moderation log with your account and the note.</p>
      </>}
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </ConsoleShell>
  );
}
