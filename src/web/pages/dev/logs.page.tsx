/** /dev › Logs: the server's redacted log ring as a filterable table with a detail drawer; refreshes while live. */
import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import type { Me } from "@/lib/account.client.ts";
import { Icons } from "@/lib/icons.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { getLogs, type LogLine } from "@/pages/admin/staff.client.ts";
import { INPUT } from "@/pages/admin/staff.layout.tsx";
import { DeclinesPanel } from "@/pages/dev/declines.panel.tsx";
import { ConsoleShell } from "@/pages/admin/console.shell.tsx";
import { Badge, BTN_SM, Modal, SheetHeader, SkeletonRows, toast, type Tone } from "@/pages/admin/console.ui.tsx";

const LOG_REFRESH_MS = 5000;
const LEVEL_TONE: Record<string, Tone> = { error: "danger", warn: "warn", info: "brand", log: "neutral" };
/** Time range choices: label -> minutes back (0 = everything kept). */
export const RANGES = { "15m": ["Last 15 minutes", 15], "1h": ["Last hour", 60], "24h": ["Last 24 hours", 1440], all: ["Since start", 0] } as const;
export type LogFilters = { level: string; kind: string; q: string; range: keyof typeof RANGES };

/** Lines inside the time range, newest first. */
export function inRange(lines: LogLine[], range: keyof typeof RANGES, now = Date.now()): LogLine[] {
  const mins = RANGES[range][1];
  return lines.filter((l) => !mins || Date.parse(l.at) >= now - mins * 60_000).reverse();
}

const time = (iso: string) => iso.slice(11, 19);

/** Table of log lines (cards on phones); a click opens the line in the drawer. */
export function LogTable({ lines, onOpen }: { lines: LogLine[]; onOpen: (l: LogLine) => void }) {
  if (!lines.length) return <EmptyState title="No matching log lines" hint="Widen the time range or clear the filters." />;
  const th = "px-3 py-2.5 text-left text-xs font-medium text-muted-foreground";
  return (
    <>
      <div className="hidden max-h-[36rem] overflow-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">Log lines</caption>
          <thead className="sticky top-0 border-b bg-card"><tr><th scope="col" className={cn(th, "w-24")}>Time</th><th scope="col" className={cn(th, "w-24")}>Level</th><th scope="col" className={cn(th, "w-24")}>Source</th><th scope="col" className={th}>Message</th></tr></thead>
          <tbody className="divide-y font-mono text-xs">
            {lines.map((l) => (
              <tr key={l.seq} onClick={() => onOpen(l)} className="cursor-pointer hover:bg-surface-hover">
                <td className="px-3 py-2 whitespace-nowrap text-muted-foreground"><time dateTime={l.at}>{time(l.at)}</time></td>
                <td className="px-3 py-2"><Badge tone={LEVEL_TONE[l.level]}>{l.level}</Badge></td>
                <td className="px-3 py-2 text-muted-foreground">{l.kind}</td>
                <td className="max-w-0 px-3 py-2"><button type="button" onClick={(e) => { e.stopPropagation(); onOpen(l); }} className="block w-full truncate text-left hover:underline">{l.text}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="Log lines" className="divide-y rounded-xl border bg-card md:hidden">
        {lines.map((l) => (
          <li key={l.seq}><button type="button" onClick={() => onOpen(l)} className="w-full space-y-1 p-3 text-left">
            <span className="flex items-center gap-2 text-xs text-muted-foreground"><Badge tone={LEVEL_TONE[l.level]}>{l.level}</Badge>{l.kind} · {time(l.at)}</span>
            <span className="line-clamp-2 block font-mono text-xs break-all">{l.text}</span>
          </button></li>
        ))}
      </ul>
    </>
  );
}

export function LogsPage({ me }: { me: Me | null }) {
  const [f, setF] = useState<LogFilters>({ level: "", kind: "", q: "", range: "1h" });
  const [view, setView] = useState<"server" | "declines">("server");
  const [live, setLive] = useState(true);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<LogLine | null>(null);
  useEffect(() => {
    if (!live || view !== "server") return;
    const t = setInterval(() => setTick((x) => x + 1), LOG_REFRESH_MS);
    return () => clearInterval(t);
  }, [live, view]);
  const logs = useAsync(() => getLogs({ level: f.level, kind: f.kind, q: f.q }), `${f.level}|${f.kind}|${f.q}`, tick);
  const [last, setLast] = useState<LogLine[] | null>(null);
  useEffect(() => { if (logs.state === "ready") setLast(logs.data.items); }, [logs]);
  const lines = logs.state === "ready" ? logs.data.items : last; // keep the old lines on screen during a refresh
  const sel = cn(INPUT, "mt-0 min-h-11 md:min-h-10 w-auto");
  return (
    <ConsoleShell me={me} current="/dev/logs" actions={
      view === "server" && <button type="button" aria-pressed={!live} onClick={() => setLive((v) => !v)} className={cn(BTN_SM, "min-h-11 md:min-h-10")}>
        {live ? <><Pause aria-hidden className="size-4" />Pause live</> : <><Play aria-hidden className="size-4" />Resume live</>}
      </button>}>
      <div role="group" aria-label="Log view" className="flex gap-1 rounded-lg bg-muted p-1 sm:w-fit">
        {([["server", "Server log"], ["declines", "Assistant declines"]] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} className={cn("min-h-11 flex-1 rounded-md px-3 text-sm font-medium md:min-h-10", view === id ? "bg-card shadow-sm" : "text-muted-foreground")}>{label}</button>
        ))}
      </div>
      {view === "declines" ? <DeclinesPanel /> : <>
      <div className="flex flex-wrap items-center gap-2">
        <div role="search" className="relative min-w-0 flex-1 basis-56">
          <Icons.search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search log text" placeholder="Search log text" className={cn(INPUT, "mt-0 min-h-11 md:min-h-10 pl-9")} />
        </div>
        <select aria-label="Level" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} className={sel}><option value="">All levels</option><option value="error">Error</option><option value="warn">Warn</option><option value="info">Info</option><option value="log">Log</option></select>
        <select aria-label="Source" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className={sel}><option value="">All sources</option><option value="request">Request errors</option><option value="console">Console</option></select>
        <select aria-label="Time range" value={f.range} onChange={(e) => setF({ ...f, range: e.target.value as LogFilters["range"] })} className={sel}>
          {Object.entries(RANGES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icons.info aria-hidden className="size-3.5" />The last 2,000 lines since the server started{live && ", refreshed every 5 seconds"}. Emails and secrets are masked.</p>
      {!lines && logs.state === "loading" && <SkeletonRows rows={8} label="Loading logs" />}
      {logs.state === "error" && <ErrorState message={logs.error.message} onRetry={() => setTick((x) => x + 1)} />}
      {lines && <LogTable lines={inRange(lines, f.range)} onOpen={setOpen} />}
      </>}
      <Modal open={open !== null} onClose={() => setOpen(null)} label="Log line" side="right" className="overflow-y-auto">
        {open && <>
          <SheetHeader title={`Log line #${open.seq}`} sub={<time dateTime={open.at}>{open.at}</time>} onClose={() => setOpen(null)} />
          <div className="space-y-4 p-5 text-sm">
            <div className="flex gap-2"><Badge tone={LEVEL_TONE[open.level]}>{open.level}</Badge><Badge>{open.kind}</Badge></div>
            <pre className="rounded-lg bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">{open.text}</pre>
            <button type="button" className={BTN_SM} onClick={() => navigator.clipboard.writeText(open.text).then(() => toast("Copied to the clipboard."), () => toast("Copy failed: the clipboard is not available.", false))}>
              <Icons.copy aria-hidden className="size-4" />Copy line
            </button>
          </div>
        </>}
      </Modal>
    </ConsoleShell>
  );
}
