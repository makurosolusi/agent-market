/** /dev › System: cards for version, uptime, database, migrations, signing keys, backups and sessions, with their actions. */
import { useState, type ReactNode } from "react";
import { Database, HardDriveDownload, KeyRound, Layers, Timer, Tag } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { byteSize, shortDate } from "@/lib/format.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { ErrorState } from "@/components/state.views.tsx";
import { backupNow, getSystem, pruneSessions, type SystemInfo } from "@/pages/admin/staff.client.ts";
import { ConsoleShell } from "@/pages/admin/console.shell.tsx";
import { Badge, BTN_SM, toast, toastError } from "@/pages/admin/console.ui.tsx";

/** "3 d 4 h" / "2 h 5 min" / "4 min". */
export function uptime(s: number): string {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

function Card({ icon, title, value, children, action }: { icon: ReactNode; title: string; value?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-4" aria-label={title}>
      <h2 className="flex items-center gap-2 text-sm text-muted-foreground [&>svg]:size-4">{icon}{title}</h2>
      {value !== undefined && <div className="text-2xl font-semibold tracking-tight break-all">{value}</div>}
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-auto pt-2">{action}</div>}
    </section>
  );
}

/** The cards for loaded system info; `busy` names the running action. */
export function SystemView({ s, busy, onBackup, onPrune }: { s: SystemInfo; busy: string; onBackup: () => void; onPrune: () => void }) {
  const pending = s.migrations.applied < s.migrations.latest;
  const active = s.signingKeys.find((k) => k.active);
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Card icon={<Tag aria-hidden />} title="Version" value={s.version}>Bun {s.bun}</Card>
        <Card icon={<Timer aria-hidden />} title="Uptime" value={uptime(s.uptimeSeconds)}>Since the last restart</Card>
        <Card icon={<Database aria-hidden />} title="Database size" value={byteSize(s.dbSizeBytes)}>SQLite, including free pages</Card>
        <Card icon={<Layers aria-hidden />} title="Migrations" value={`${s.migrations.applied} / ${s.migrations.latest}`}>
          {pending ? <Badge tone="warn">Pending: restart to apply</Badge> : <Badge tone="ok">Up to date</Badge>}
        </Card>
        <Card icon={<KeyRound aria-hidden />} title="Signing keys" value={s.signingKeys.length}>
          <ul className="space-y-0.5">{s.signingKeys.map((k) => <li key={k.keyId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"><span className="font-mono break-all">{k.keyId}</span>{k.active && <Badge tone="ok">active</Badge>}<span>from {shortDate(k.validFrom)}</span></li>)}</ul>
          {!active && <Badge tone="danger">No active key</Badge>}
        </Card>
        <Card icon={<HardDriveDownload aria-hidden />} title="Backups" value={s.backups ? s.backups.count : "—"}
          action={<button type="button" className={BTN_SM} disabled={!s.backups || busy !== ""} onClick={onBackup}><Icons.save aria-hidden className="size-4" />{busy === "backup" ? "Backing up…" : "Back up now"}</button>}>
          {!s.backups ? "In-memory database: nothing to back up." : s.backups.latest ? <>Latest <span className="font-mono text-xs break-all">{s.backups.latest.file}</span> · {byteSize(s.backups.latest.bytes)}</> : "No backups yet."}
        </Card>
        <Card icon={<Icons.signOut aria-hidden />} title="Sessions"
          action={<button type="button" className={BTN_SM} disabled={busy !== ""} onClick={onPrune}><Icons.delete aria-hidden className="size-4" />{busy === "prune" ? "Pruning…" : "Prune expired"}</button>}>
          Expired sessions are dropped automatically; prune now to shrink the table at once.
        </Card>
      </div>
      <section aria-labelledby="settings-h" className="space-y-2">
        <h2 id="settings-h" className="font-semibold">Settings source</h2>
        <p className="text-sm text-muted-foreground">Where each setting comes from. Values are never shown here.</p>
        <ul className="grid divide-y rounded-xl border bg-card text-sm sm:grid-cols-2 sm:divide-y-0">
          {s.settings.map((x) => (
            <li key={x.key} className="flex items-center justify-between gap-2 border-b px-3 py-2 sm:odd:border-r">
              <span className="font-mono text-xs break-all">{x.key}</span>
              <Badge tone={x.source === "env" ? "brand" : x.source === "db" ? "ok" : "neutral"}>{x.source === "unset" ? "not set" : x.source}</Badge>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function SystemPage({ me }: { me: Me | null }) {
  const [n, setN] = useState(0);
  const [busy, setBusy] = useState("");
  const sys = useAsync(() => getSystem(), "system", n);
  const run = (what: string, f: () => Promise<string>) => {
    setBusy(what);
    f().then((text) => { toast(text); setN((x) => x + 1); }, toastError).finally(() => setBusy(""));
  };
  const backup = () => run("backup", () => backupNow().then((r) => `Backup written: ${r.file}`));
  return (
    <ConsoleShell me={me} current="/dev/system" actions={
      <button type="button" className={cn(BTN_SM, "min-h-11 md:min-h-10 bg-primary text-primary-foreground hover:bg-primary/90")} disabled={busy !== "" || sys.state !== "ready" || !sys.data.backups} onClick={backup}><Icons.save aria-hidden className="size-4" />Back up now</button>}>
      {sys.state === "loading" && <div role="status" aria-label="Loading system info" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted" />)}</div>}
      {sys.state === "error" && <ErrorState message={sys.error.message} onRetry={() => setN((x) => x + 1)} />}
      {sys.state === "ready" && <SystemView s={sys.data} busy={busy} onBackup={backup} onPrune={() => run("prune", () => pruneSessions().then((r) => `Removed ${r.removed} expired session${r.removed === 1 ? "" : "s"}.`))} />}
    </ConsoleShell>
  );
}
