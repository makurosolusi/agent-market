import { useState } from "react";
import { fileReport, REPORT_REASONS } from "@/lib/account.client.ts";
import { Icons } from "@/lib/icons.ts";
import { MarketError } from "@/lib/market.client.ts";

const NOTE_MAX = 500;
const field = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

/** "Report" button that opens a small form (reason + note) and sends POST /v1/reports. `target` is "author/slug" or a review/comment id. */
export function ReportButton({ kind, target, label = "Report" }: { kind: "agent" | "review" | "comment"; target: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string>(REPORT_REASONS[0][0]);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent" | string>("idle");

  if (state === "sent") return <p role="status" className="text-sm text-muted-foreground">Thanks, your report was sent to the moderators.</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label={label === "Report" ? `Report this ${kind}` : undefined} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm text-muted-foreground underline hover:bg-surface-hover">
        <Icons.report aria-hidden className="size-4" />{label}
      </button>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      await fileReport(kind, target, reason, note);
      setState("sent");
    } catch (err) {
      setState(err instanceof MarketError && err.status === 401 ? "Sign in with GitHub to report." : (err as Error).message);
    }
  };
  return (
    <form onSubmit={submit} className="my-2 max-w-md space-y-2 rounded-md border bg-card p-3">
      <label className="block text-sm font-medium">Reason
        <select value={reason} onChange={(e) => setReason(e.target.value)} className={field}>
          {REPORT_REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium">Details (optional)
        <textarea value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} rows={3} className="mt-1 block w-full rounded-md border border-input bg-background p-3 text-sm" />
      </label>
      {state !== "idle" && state !== "busy" && <p role="alert" className="flex items-center gap-2 text-sm text-danger"><Icons.error aria-hidden className="size-4 shrink-0" />{state}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={state === "busy"} className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"><Icons.send aria-hidden className="size-4" />Send report</button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-md px-4 text-sm">Cancel</button>
      </div>
    </form>
  );
}
