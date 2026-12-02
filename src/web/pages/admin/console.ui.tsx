/** Small building blocks of the /admin and /dev console: modal and side sheet, row menu, toasts, badges, tooltip, switch, skeletons. */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Icons, NOTICE_ICON } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";

export const BTN_SM = "inline-flex min-h-11 md:min-h-9 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-surface-hover disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:hover:bg-transparent";
const MENU_ROOM_PX = 320;
export const ICON_BTN = "inline-flex size-11 md:size-9 items-center justify-center rounded-md hover:bg-surface-hover aria-disabled:opacity-40 disabled:opacity-40";

/**
 * Native modal <dialog>: focus trap, Esc and backdrop close, focus back to the opener. `side` makes it a full-height sheet
 * (right: detail sheets; left: the phone nav drawer).
 */
export function Modal({ open, onClose, label, side, className, children }: {
  open: boolean; onClose: () => void; label: string; side?: "left" | "right"; className?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-label={label} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={cn("bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50",
        side ? "fixed top-0 m-0 h-dvh max-h-dvh border-0" : "m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border",
        side === "right" && "right-0 left-auto w-[min(34rem,100vw)] border-l",
        side === "left" && "left-0 w-[min(18rem,85vw)] border-r", className)}>
      {open && children}
    </dialog>
  );
}

/** Title row of a sheet or dialog with a close button. */
export function SheetHeader({ title, sub, onClose }: { title: ReactNode; sub?: ReactNode; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex items-start gap-3 border-b bg-card px-5 py-4">
      <div className="min-w-0 flex-1"><h2 className="text-lg font-semibold break-words">{title}</h2>{sub && <div className="text-sm text-muted-foreground">{sub}</div>}</div>
      <button type="button" onClick={onClose} aria-label="Close" className={ICON_BTN}><Icons.close aria-hidden className="size-4" /></button>
    </div>
  );
}

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; /** Shown under the label; the item is inert. */ disabledReason?: string | null }

/** "⋯" button with a keyboard menu (arrows, Home/End, Esc returns focus). Disabled items stay focusable and say why. */
export function ActionMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  // Fixed to the viewport so a scrolling table cannot clip it; opens upwards near the bottom edge.
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const all = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    if (!open) return;
    all()[0]?.focus();
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", outside);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("mousedown", outside); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [open]);
  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    const list = all();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); list[(i + list.length) % list.length]?.focus(); };
    if (e.key === "Escape") { e.stopPropagation(); setOpen(false); button.current?.focus(); }
    else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
  };
  return (
    <div ref={box} className="relative" onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => {
        const r = button.current!.getBoundingClientRect();
        const up = r.bottom > window.innerHeight - MENU_ROOM_PX;
        setPos({ right: window.innerWidth - r.right, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
        setOpen((o) => !o);
      }} className={ICON_BTN}>
        <Icons.more aria-hidden className="size-4" />
      </button>
      {open && (
        <div role="menu" aria-label={label} style={pos} className="fixed z-30 w-60 rounded-lg border bg-card p-1 text-left shadow-lg">
          {items.map((m) => (
            <button key={m.label} type="button" role="menuitem" aria-disabled={m.disabledReason ? true : undefined}
              onClick={() => { if (m.disabledReason) return; setOpen(false); button.current?.focus(); m.onSelect(); }}
              className={cn("flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none",
                m.danger && "text-danger", m.disabledReason && "cursor-not-allowed opacity-60")}>
              <span className="mt-0.5 shrink-0 [&>svg]:size-4">{m.icon}</span>
              <span className="min-w-0"><span className="block">{m.label}</span>{m.disabledReason && <span className="block text-xs text-muted-foreground">{m.disabledReason}</span>}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Hover/focus tooltip for a control; the control points at it with aria-describedby. */
export function Tip({ text, children }: { text: string | null | undefined; children: (describedBy: string | undefined) => ReactNode }) {
  const id = useId();
  if (!text) return <>{children(undefined)}</>;
  return (
    <span className="group relative inline-flex">
      {children(id)}
      <span role="tooltip" id={id} className="pointer-events-none invisible absolute bottom-full left-1/2 z-40 mb-1.5 w-max max-w-56 -translate-x-1/2 rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground opacity-0 shadow group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">{text}</span>
    </span>
  );
}

const TONES = { neutral: "bg-muted text-foreground", ok: "bg-ok-bg text-ok", warn: "bg-warn-bg text-warn", danger: "bg-danger-bg text-danger", brand: "bg-brand/15 text-brand" } as const;
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) =>
  <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>;

/** Accessible on/off switch (role=switch). */
export function Switch({ on, label, disabled, onChange, describedBy }: { on: boolean; label: string; disabled?: boolean; onChange: () => void; describedBy?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} aria-describedby={describedBy} disabled={disabled} onClick={onChange}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-brand" : "bg-input/40")}>
      <span aria-hidden className={cn("block size-5 rounded-full bg-background shadow transition-transform", on ? "translate-x-5" : "translate-x-0")} />
    </button>
  );
}

/** Placeholder rows while a table loads. */
export function SkeletonRows({ rows = 5, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="divide-y rounded-xl border bg-card">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-3">
          <span className="size-8 animate-pulse rounded-full bg-muted" />
          <span className="h-3 flex-1 animate-pulse rounded bg-muted" />
          <span className="hidden h-3 w-24 animate-pulse rounded bg-muted sm:block" />
        </div>
      ))}
    </div>
  );
}

// Toasts: one store for the console, rendered by <Toaster/> in the console shell.
export interface ToastItem { id: number; ok: boolean; text: string }
const TOAST_MS = 5000;
let toasts: ToastItem[] = [];
let toastSeq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const dismissToast = (id: number) => { toasts = toasts.filter((t) => t.id !== id); emit(); };
/** Shows a result toast; errors stay until dismissed. */
export function toast(text: string, ok = true): void {
  const id = ++toastSeq;
  toasts = [...toasts.slice(-3), { id, ok, text }];
  emit();
  if (ok) setTimeout(() => dismissToast(id), TOAST_MS);
}
/** Toast for a failed call: the server's message. */
export const toastError = (e: unknown) => toast(e instanceof Error ? e.message : String(e), false);

export function Toaster() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => toasts, () => toasts);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 left-4 z-50 flex flex-col items-end gap-2 sm:left-auto">
      {list.map((t) => (
        <div key={t.id} role={t.ok ? "status" : "alert"} className={cn("pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-lg border bg-card p-3 text-sm shadow-lg", !t.ok && "border-danger/40")}>
          {t.ok ? <NOTICE_ICON.ok aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" /> : <NOTICE_ICON.error aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />}
          <p className="min-w-0 flex-1 break-words">{t.text}</p>
          <button type="button" onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="-m-1 inline-flex size-7 items-center justify-center rounded hover:bg-surface-hover"><Icons.close aria-hidden className="size-3.5" /></button>
        </div>
      ))}
    </div>
  );
}
