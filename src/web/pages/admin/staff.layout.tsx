import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icons, NOTICE_ICON } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";
import { ErrorState } from "@/components/state.views.tsx";

export const BTN = "inline-flex min-h-11 items-center justify-center rounded-md border px-4 text-sm font-medium disabled:opacity-50";
export const BTN_PRIMARY = "inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50";
export const BTN_DANGER = "inline-flex min-h-11 items-center justify-center rounded-md border border-danger px-4 text-sm font-medium text-danger disabled:opacity-50";
export const BTN_DANGER_SOLID = "inline-flex min-h-11 items-center justify-center rounded-md bg-danger px-4 text-sm font-medium text-background disabled:opacity-50";
export const INPUT = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal disabled:opacity-60";
export const Skeleton = () => <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;

/** Live region for action results (aria-live) and errors (role=alert). */
export function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  const Icon = msg ? NOTICE_ICON[msg.ok ? "ok" : "error"] : null;
  return (
    <p aria-live="polite" role={msg && !msg.ok ? "alert" : "status"} className={cn("flex min-h-5 items-center gap-1.5 text-sm", msg && !msg.ok && "text-danger")}>
      {Icon && <Icon aria-hidden className="size-4 shrink-0" />}{msg?.text ?? ""}
    </p>
  );
}

/** "Load more" for a cursor list, with its own error line. */
export function LoadMore({ next, busy, error, onMore }: { next: string | null; busy: boolean; error: Error | null; onMore: () => void }) {
  return (
    <>
      {error && <ErrorState message={error.message} onRetry={onMore} />}
      {next && <button type="button" className={BTN} disabled={busy} onClick={onMore}><Icons.down aria-hidden className="mr-1.5 size-4" />{busy ? "Loading…" : "Load more"}</button>}
    </>
  );
}

export interface ConfirmSpec {
  title: string;
  body: string;
  confirmLabel: string;
  /** A reason is asked for: "required" refuses an empty one. */
  reason?: "required" | "optional";
  /** Label of the reason field (default "Reason"). */
  reasonLabel?: string;
  /** The user must type this (e.g. the handle) before confirming. */
  typeToConfirm?: string;
  danger?: boolean;
  /** A choice to make first (e.g. the new role), as radio buttons with a description each. */
  choices?: { value: string; label: string; hint: string }[];
  initialChoice?: string;
  /** Pre-selected choice when it differs from the current one. */
  defaultChoice?: string;
  /** Why confirming is not allowed (for the current choice); shown in the dialog and the confirm button is disabled. */
  blockedBy?: (choice: string) => string | null;
  onConfirm: (reason: string, choice: string) => void;
}

/** Why a confirm dialog's button is disabled for what was entered, or null when it may be confirmed. */
export function confirmBlocked(spec: ConfirmSpec, v: { reason: string; typed: string; choice: string }): string | null {
  const why = spec.blockedBy?.(v.choice);
  if (why) return why;
  if (spec.choices && v.choice === spec.initialChoice) return "Pick a different option.";
  if (spec.reason === "required" && !v.reason.trim()) return "A reason is required.";
  if (spec.typeToConfirm !== undefined && v.typed !== spec.typeToConfirm) return `Type ${spec.typeToConfirm} to confirm.`;
  return null;
}

/**
 * Native modal <dialog> (focus trap, Esc to cancel) naming the target; destructive actions can ask for a reason or a typed
 * handle, and a blocked action says why instead of failing on the server.
 */
export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [choice, setChoice] = useState("");
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (spec && !d.open) { setReason(""); setTyped(""); setChoice(spec.defaultChoice ?? spec.initialChoice ?? ""); d.showModal(); queueMicrotask(() => d.querySelector<HTMLElement>("input:not([type=radio]), textarea")?.focus()); }
    if (!spec && d.open) d.close();
  }, [spec]);
  const pick = choice || spec?.defaultChoice || spec?.initialChoice || "";
  const blocked = spec ? confirmBlocked(spec, { reason, typed, choice: pick }) : "closed";
  const hard = spec?.blockedBy?.(pick) ?? null;
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="confirm-title" className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50">
      {spec && (
        <form method="dialog" className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); if (!blocked) { spec.onConfirm(reason.trim(), pick); onClose(); } }}>
          <div className="flex items-start gap-3">
            {spec.danger && <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-danger-bg text-danger"><Icons.warning aria-hidden className="size-4" /></span>}
            <div className="min-w-0 space-y-1">
              <h2 id="confirm-title" className="text-lg font-semibold break-words">{spec.title}</h2>
              <p className="text-sm break-words text-muted-foreground">{spec.body}</p>
            </div>
          </div>
          {spec.choices && (
            <fieldset className="space-y-2">
              <legend className="sr-only">Choose</legend>
              {spec.choices.map((c) => (
                <label key={c.value} className={cn("flex cursor-pointer gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/5")}>
                  <input type="radio" name="choice" value={c.value} checked={pick === c.value} onChange={() => setChoice(c.value)} className="mt-0.5 size-4" />
                  <span><span className="block font-medium">{c.label}{c.value === spec.initialChoice && <span className="font-normal text-muted-foreground"> (current)</span>}</span><span className="block text-muted-foreground">{c.hint}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          {hard && <p role="alert" className="flex gap-2 rounded-lg bg-warn-bg p-3 text-sm text-warn"><Icons.warning aria-hidden className="mt-0.5 size-4 shrink-0" />{hard}</p>}
          {spec.reason && !hard && (
            <label className="block text-sm font-medium">{spec.reasonLabel ?? "Reason"}{spec.reason === "optional" && <span className="font-normal text-muted-foreground"> (optional)</span>}
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} required={spec.reason === "required"} className={`${INPUT} py-2`} />
            </label>
          )}
          {spec.typeToConfirm !== undefined && !hard && (
            <label className="block text-sm font-medium">Type <span className="font-mono">{spec.typeToConfirm}</span> to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className={INPUT} />
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={BTN} onClick={onClose}>Cancel</button>
            <button type="submit" disabled={blocked !== null} className={spec.danger ? BTN_DANGER_SOLID : BTN_PRIMARY}>
              {spec.danger && spec.typeToConfirm !== undefined && <Icons.delete aria-hidden className="mr-1.5 size-4" />}{spec.confirmLabel}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
