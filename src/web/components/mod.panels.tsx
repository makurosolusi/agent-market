import { useState } from "react";
import type { LogItem, QueueItem, ReportItem } from "@/lib/account.client.ts";
import { shortDate } from "@/lib/format.ts";
import { EmptyState } from "@/components/state.views.tsx";
import { agentHref } from "@/lib/path.route.ts";
import { Icons } from "@/lib/icons.ts";
import { QueueCode } from "@/components/queue.code.tsx";

const BTN = "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-4 text-sm font-medium hover:bg-surface-hover";
const I = "size-4";
const LIST = "divide-y rounded-xl border bg-card";

const REASON_TEXT: Record<string, string> = {
  "first-publishes": "First publishes by a new author", "scan-warn": "The safety scan raised a warning", "mcp-tool": "Requests MCP tools",
  "reserved-name": "Uses a reserved name", "agent-review": "The bot is already under review", "agent-unlisted": "The bot is unlisted", "contains-code": "Contains code that runs on the user's machine",
};
/** Plain-text reasons for a queue item's comma-separated tokens; unknown tokens are shown as they are, reports as "Reported ...". */
export function queueReasonText(reason: string): string {
  return reason.split(",").map((t) => REASON_TEXT[t] ?? (t.startsWith("reports:") ? `Reported (${t.split(":")[1]})` : t)).join("; ");
}

/** Pending review queue: approve, or reject with a required reason. Findings come from the publish scan. */
export function QueuePanel({ items, onApprove, onReject }: { items: QueueItem[]; onApprove: (id: number) => void; onReject: (id: number, reason: string) => void }) {
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  if (!items.length) return <EmptyState title="The review queue is empty" hint="New versions that need a human look will appear here." />;
  return (
    <ul className={LIST}>
      {items.map((q) => (
        <li key={q.id} className="space-y-2 p-3 text-sm">
          <p className="font-medium break-words">
            {q.agent ? <a className="underline" href={agentHref(q.agent)}>{q.agent}</a> : "unknown agent"}{q.version && <span className="font-mono"> v{q.version}</span>}
            <span className="ml-2 font-normal text-muted-foreground">{shortDate(q.createdAt)}</span>
          </p>
          <p>Why it is here: {queueReasonText(q.reason)}</p>
          {q.agent && q.version && q.reason.split(",").includes("contains-code") && <QueueCode agent={q.agent} version={q.version} />}
          {q.scan?.findings?.length ? <ul className="list-disc pl-5 text-muted-foreground">{q.scan.findings.map((f, i) => <li key={i}>line {f.line}: {f.message}</li>)}</ul> : null}
          {rejecting === q.id ? (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) { onReject(q.id, reason.trim()); setRejecting(null); setReason(""); } }}>
              <label className="block font-medium">Reason (shown to the author)
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required className="mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3" />
              </label>
              <div className="flex gap-2"><button type="submit" className={BTN}><Icons.close aria-hidden className={I} />Confirm reject</button><button type="button" className="min-h-11 px-4" onClick={() => setRejecting(null)}>Cancel</button></div>
            </form>
          ) : (
            <div className="flex gap-2"><button type="button" className={BTN} onClick={() => onApprove(q.id)}><Icons.published aria-hidden className={I} />Approve</button><button type="button" className={BTN} onClick={() => setRejecting(q.id)}><Icons.close aria-hidden className={I} />Reject</button></div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Open reports: mark each as actioned (you acted on it) or dismissed. */
export function ReportsPanel({ items, onResolve }: { items: ReportItem[]; onResolve: (id: number, outcome: "actioned" | "dismissed") => void }) {
  if (!items.length) return <EmptyState title="No open reports" hint="Reports from signed-in users show up here." />;
  return (
    <ul className={LIST}>
      {items.map((r) => (
        <li key={r.id} className="space-y-2 p-3 text-sm">
          <p className="font-medium break-words">{r.targetKind}: {r.target ?? "(removed)"}<span className="ml-2 font-normal text-muted-foreground">{r.reason} · {shortDate(r.createdAt)}</span></p>
          {r.note && <p className="whitespace-pre-wrap break-words">{r.note}</p>}
          <div className="flex gap-2">
            <button type="button" className={BTN} onClick={() => onResolve(r.id, "actioned")}><Icons.published aria-hidden className={I} />Mark actioned</button>
            <button type="button" className={BTN} onClick={() => onResolve(r.id, "dismissed")}><Icons.hide aria-hidden className={I} />Dismiss</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Append-only log of every moderator action, newest first. */
export function LogPanel({ items }: { items: LogItem[] }) {
  if (!items.length) return <EmptyState title="Nothing logged yet" hint="Approvals, rejections, hides and yanks are recorded here." />;
  return (
    <ul className={LIST}>
      {items.map((e) => (
        <li key={e.id} className="p-3 text-sm break-words">
          <span className="font-medium">{e.action}</span> on {e.targetKind} #{e.targetId}
          <span className="text-muted-foreground"> · {e.actorId === null ? "system" : `user #${e.actorId}`} · {shortDate(e.createdAt)}</span>
          {e.reason && <p className="mt-1 text-muted-foreground">{e.reason}</p>}
        </li>
      ))}
    </ul>
  );
}
