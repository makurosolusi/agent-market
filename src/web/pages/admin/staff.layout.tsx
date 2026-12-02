import { useEffect, useRef, useState, type ReactNode } from "react";
import { navigate } from "@/lib/path.route.ts";
import { cn } from "@/lib/cn.ts";
import { ErrorState } from "@/components/state.views.tsx";

export const BTN = "inline-flex min-h-11 items-center justify-center rounded-md border px-4 text-sm font-medium disabled:opacity-50";
export const BTN_PRIMARY = "inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50";
export const BTN_DANGER = "inline-flex min-h-11 items-center justify-center rounded-md border border-danger px-4 text-sm font-medium text-danger disabled:opacity-50";
export const INPUT = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal disabled:opacity-60";
export const Skeleton = () => <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-xl border bg-muted" />;

export interface NavItem { href: string; label: string }

/**
 * Admin / Dev frame: a left sub-navigation from `sm` up, a labelled select on phones (375 px), and the section body.
 * `current` is the href of the open section.
 */
export function StaffLayout({ title, items, current, children }: { title: string; items: NavItem[]; current: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:gap-6">
      <nav aria-label={`${title} sections`} className="hidden w-48 shrink-0 sm:block">
        <p className="mb-2 px-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.href}>
              <a href={i.href} aria-current={i.href === current ? "page" : undefined}
                className={cn("flex min-h-11 items-center rounded-md px-3 text-sm font-medium hover:bg-surface-hover", i.href === current && "bg-muted")}>{i.label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <label className="block text-sm font-medium sm:hidden">{title} section
        <select value={current} onChange={(e) => navigate(e.target.value)} className={INPUT}>
          {items.map((i) => <option key={i.href} value={i.href}>{i.label}</option>)}
        </select>
      </label>
      <section className="min-w-0 flex-1 space-y-4">{children}</section>
    </div>
  );
}

/** Live region for action results (aria-live) and errors (role=alert). */
export function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return <p aria-live="polite" role={msg && !msg.ok ? "alert" : "status"} className={cn("min-h-5 text-sm", msg && !msg.ok && "text-danger")}>{msg?.text ?? ""}</p>;
}

/** "Load more" for a cursor list, with its own error line. */
export function LoadMore({ next, busy, error, onMore }: { next: string | null; busy: boolean; error: Error | null; onMore: () => void }) {
  return (
    <>
      {error && <ErrorState message={error.message} onRetry={onMore} />}
      {next && <button type="button" className={BTN} disabled={busy} onClick={onMore}>{busy ? "Loading…" : "Load more"}</button>}
    </>
  );
}

export interface ConfirmSpec {
  title: string;
  body: string;
  confirmLabel: string;
  /** A reason is asked for: "required" refuses an empty one. */
  reason?: "required" | "optional";
  /** The user must type this (e.g. the handle) before confirming. */
  typeToConfirm?: string;
  danger?: boolean;
  onConfirm: (reason: string) => void;
}

/** Native modal <dialog> (focus trap, Esc to cancel) naming the target; destructive actions can ask for a reason or a typed handle. */
export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (spec && !d.open) { setReason(""); setTyped(""); d.showModal(); }
    if (!spec && d.open) d.close();
  }, [spec]);
  const blocked = !spec || (spec.reason === "required" && !reason.trim()) || (spec.typeToConfirm !== undefined && typed !== spec.typeToConfirm);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="confirm-title" className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground backdrop:bg-black/50">
      {spec && (
        <form method="dialog" className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); if (!blocked) { spec.onConfirm(reason.trim()); onClose(); } }}>
          <h2 id="confirm-title" className="text-lg font-semibold">{spec.title}</h2>
          <p className="text-sm break-words">{spec.body}</p>
          {spec.reason && (
            <label className="block text-sm font-medium">Reason{spec.reason === "optional" && " (optional)"}
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required={spec.reason === "required"} className={INPUT} />
            </label>
          )}
          {spec.typeToConfirm !== undefined && (
            <label className="block text-sm font-medium">Type <span className="font-mono">{spec.typeToConfirm}</span> to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className={INPUT} />
            </label>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={BTN} onClick={onClose}>Cancel</button>
            <button type="submit" disabled={blocked} className={spec.danger ? BTN_DANGER : BTN_PRIMARY}>{spec.confirmLabel}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
