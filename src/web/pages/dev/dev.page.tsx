import { useEffect, useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import type { Route } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { byteSize } from "@/lib/format.ts";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { backupNow, getFlags, getLogs, getSystem, pruneSessions, setFlag, type Flag } from "@/pages/admin/staff.client.ts";
import { BTN, ConfirmDialog, INPUT, Notice, Skeleton, StaffLayout, type ConfirmSpec, type NavItem } from "@/pages/admin/staff.layout.tsx";
import { UsersPanel } from "./users.panel.tsx";

export const DEV_NAV: NavItem[] = [
  { href: "/dev/users", label: "Users" }, { href: "/dev/logs", label: "Logs" }, { href: "/dev/system", label: "System" }, { href: "/dev/flags", label: "Flags" },
];
const LOG_REFRESH_MS = 5000;
type Msg = { ok: boolean; text: string } | null;

/** Server log tail (already redacted by the server), filtered, refreshed every 5 s while open. */
function LogsPanel() {
  const [f, setF] = useState({ level: "", kind: "", q: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), LOG_REFRESH_MS); return () => clearInterval(t); }, []);
  const logs = useAsync(() => getLogs(f), JSON.stringify(f), tick);
  const [last, setLast] = useState<typeof logs | null>(null);
  useEffect(() => { if (logs.state !== "loading") setLast(logs); }, [logs]);
  const shown = logs.state === "loading" ? last : logs; // keep the old lines on screen during a refresh
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <label className="text-sm font-medium">Filter text<input type="search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} className={INPUT} /></label>
        <label className="text-sm font-medium">Level<select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} className={INPUT}><option value="">All</option><option value="error">Error</option><option value="warn">Warn</option><option value="info">Info</option><option value="log">Log</option></select></label>
        <label className="text-sm font-medium">Source<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className={INPUT}><option value="">All</option><option value="request">Request errors</option><option value="console">Console</option></select></label>
      </div>
      <p className="text-xs text-muted-foreground">Last 2,000 lines since the server started; refreshes every 5 seconds. Emails and secrets are masked.</p>
      {!shown && <Skeleton />}
      {shown?.state === "error" && <ErrorState message={shown.error.message} onRetry={() => setTick((x) => x + 1)} />}
      {shown?.state === "ready" && (shown.data.items.length === 0 ? <p className="text-sm text-muted-foreground">No matching lines.</p> : (
        <ol aria-label="Log lines" className="max-h-[32rem] overflow-auto rounded-xl border bg-card p-2 font-mono text-xs">
          {[...shown.data.items].reverse().map((l) => (
            <li key={l.seq} className={`break-all whitespace-pre-wrap py-0.5 ${l.level === "error" ? "text-danger" : l.level === "warn" ? "text-warn" : ""}`}>
              <span className="text-muted-foreground">{l.at.slice(11, 19)}</span> {l.level.toUpperCase()} {l.text}
            </li>
          ))}
        </ol>
      ))}
    </div>
  );
}

/** Version, runtime, DB, migrations, signing keys, where each setting comes from; backup and session prune. */
function SystemPanel() {
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const sys = useAsync(() => getSystem(), "system", n);
  const run = (f: () => Promise<string>) => { setMsg(null); f().then((text) => { setMsg({ ok: true, text }); setN((x) => x + 1); }, (e: Error) => setMsg({ ok: false, text: e.message })); };
  if (sys.state === "loading") return <Skeleton />;
  if (sys.state === "error") return <ErrorState message={sys.error.message} onRetry={() => setN((x) => x + 1)} />;
  const s = sys.data;
  const row = (k: string, v: string) => <div className="flex justify-between gap-4 border-t py-2 first:border-t-0"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-mono break-all">{v}</dd></div>;
  return (
    <div className="space-y-4">
      <dl className="rounded-xl border bg-card px-4 text-sm">
        {row("Version", s.version)}{row("Bun", s.bun)}{row("Uptime", `${Math.floor(s.uptimeSeconds / 3600)} h ${Math.floor((s.uptimeSeconds % 3600) / 60)} min`)}
        {row("Database size", byteSize(s.dbSizeBytes))}{row("Migrations", `${s.migrations.applied} of ${s.migrations.latest}${s.migrations.applied < s.migrations.latest ? " (pending)" : ""}`)}
        {row("Signing keys", s.signingKeys.map((k) => `${k.keyId}${k.active ? " (active)" : ""}`).join(", "))}
      </dl>
      <details className="rounded-xl border p-3 text-sm">
        <summary className="min-h-11 cursor-pointer content-center font-medium">Settings source</summary>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">{s.settings.map((x) => <li key={x.key} className="flex justify-between gap-2 font-mono text-xs"><span className="break-all">{x.key}</span><span>{x.source}</span></li>)}</ul>
      </details>
      <section aria-labelledby="maint-h" className="space-y-2 rounded-xl border p-4">
        <h2 id="maint-h" className="font-semibold">Maintenance</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BTN} onClick={() => run(() => backupNow().then((r) => `Backup written: ${r.file}`))}>Back up database now</button>
          <button type="button" className={BTN} onClick={() => run(() => pruneSessions().then((r) => `Removed ${r.removed} expired sessions.`))}>Prune expired sessions</button>
        </div>
        <Notice msg={msg} />
      </section>
    </div>
  );
}

const FLAG_TEXT: Record<string, [string, string]> = {
  MAINTENANCE: ["Maintenance mode", "Pauses every change (publishing, reviews, settings) for everyone but super admins. Browsing and downloads keep working."],
  GITHUB_LOGIN: ["GitHub sign-in", "Offers “Sign in with GitHub” when a GitHub OAuth app is configured."],
  REQUIRE_REVIEW: ["Require review before bots are listed", "Off (default): every publish is listed at once; only blocked content is refused. On: new authors' first 3 publishes and flagged ones wait for a moderator. Admins are never queued. Turning it off publishes the bots waiting only for review."],
  LOCAL_LOGIN: ["Password sign-in", "Break-glass local accounts. Unset, it is on only while local password accounts exist."],
};

/** Feature flags with a confirm step; env-pinned flags are read-only. */
export function FlagsView({ flags, onToggle }: { flags: Flag[]; onToggle: (f: Flag) => void }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {flags.map((f) => {
        const [label, hint] = FLAG_TEXT[f.key] ?? [f.key, ""];
        return (
          <li key={f.key} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{label} <span className="font-mono text-xs text-muted-foreground">{f.key}</span></p>
              <p className="text-muted-foreground">{hint}</p>
              {f.fromEnv && <p className="text-xs text-muted-foreground">Set by the {f.key} environment variable.</p>}
              {f.isDefault && <p className="text-xs text-muted-foreground">Not set; using the default.</p>}
            </div>
            <button type="button" role="switch" aria-checked={f.on} aria-label={label} disabled={f.fromEnv} onClick={() => onToggle(f)}
              className={`${BTN} min-w-20 ${f.on ? "bg-primary text-primary-foreground" : ""}`}>{f.on ? "On" : "Off"}</button>
          </li>
        );
      })}
    </ul>
  );
}

function FlagsPanel() {
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const flags = useAsync(() => getFlags(), "flags", n);
  if (flags.state === "loading") return <Skeleton />;
  if (flags.state === "error") return <ErrorState message={flags.error.message} onRetry={() => setN((x) => x + 1)} />;
  const toggle = (f: Flag) => setConfirm({
    title: `Turn ${FLAG_TEXT[f.key]?.[0] ?? f.key} ${f.on ? "off" : "on"}?`, body: FLAG_TEXT[f.key]?.[1] ?? "", confirmLabel: f.on ? "Turn off" : "Turn on", danger: f.key === "MAINTENANCE" && !f.on,
    onConfirm: () => setFlag(f.key, !f.on).then((r) => { setMsg({ ok: true, text: `${f.key} is ${f.on ? "off" : "on"}.${r.approved ? ` ${r.approved} bot${r.approved === 1 ? "" : "s"} waiting ${r.approved === 1 ? "was" : "were"} published.` : ""}` }); setN((x) => x + 1); }, (e: Error) => setMsg({ ok: false, text: e.message })),
  });
  return (
    <div className="space-y-3">
      {flags.data.items.find((f) => f.key === "MAINTENANCE")?.on && <p role="status" className="rounded-xl border bg-warn-bg p-3 text-sm text-warn">Maintenance mode is on: only super admins can make changes.</p>}
      <FlagsView flags={flags.data.items} onToggle={toggle} />
      <Notice msg={msg} />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

/** /dev/* for super admins (RequireRole guards it; every /v1/dev call checks the role). /dev opens Users. */
export function DevPage({ route, me }: { route: Route; me: Me | null }) {
  const path = route.path === "/dev" ? "/dev/users" : route.path;
  const item = DEV_NAV.find((i) => i.href === path);
  if (!item) return <StatusPage code={404} title="Page not found" hint={`Nothing lives at ${route.path}.`} />;
  return (
    <StaffLayout title="Dev" items={DEV_NAV} current={path}>
      <h1 className="text-2xl font-semibold">{item.label}</h1>
      {path === "/dev/users" && <UsersPanel route={route} me={me} />}
      {path === "/dev/logs" && <LogsPanel />}
      {path === "/dev/system" && <SystemPanel />}
      {path === "/dev/flags" && <FlagsPanel />}
    </StaffLayout>
  );
}
