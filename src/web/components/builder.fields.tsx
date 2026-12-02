import { cloneElement, useId, type ReactElement, type ReactNode } from "react";
import { AlertTriangle, XCircle } from "lucide-react";
import type { Finding } from "@/lib/builder.form.ts";
import { cn } from "@/lib/cn.ts";

export const inputCls = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal";

/**
 * Lint/scan findings for one field: blocking ones in red ("Must fix"), warnings in amber ("Review"). Text, not colour alone.
 * With `onPick`, a finding that has a line is a button that shows that line.
 */
export function FindingList({ findings, id, onPick }: { findings: Finding[]; id?: string; onPick?: (f: Finding) => void }) {
  if (!findings.length) return null;
  return (
    <ul id={id} className="mt-1 space-y-1 text-sm" data-findings>
      {findings.map((f, i) => (
        <li key={i} className={cn("flex items-start gap-1.5 rounded-md px-2 py-1", f.blocking ? "bg-danger-bg text-danger" : "bg-warn-bg text-warn")}>
          {f.blocking ? <XCircle aria-hidden className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />}
          {onPick && f.line
            ? <button type="button" className="text-left underline decoration-dotted underline-offset-2" onClick={() => onPick(f)}><span className="font-medium">{f.blocking ? "Must fix: " : "Review: "}</span>{f.message}</button>
            : <span><span className="font-medium">{f.blocking ? "Must fix: " : "Review: "}</span>{f.message}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * Labelled control with helper text, an optional counter and the findings that concern it. The single child
 * control gets the id, aria-describedby and aria-invalid wired up.
 */
export function Field({ label, hint, count, findings = [], onPick, children }: {
  label: ReactNode; hint?: ReactNode; count?: { n: number; max: number; unit?: string }; findings?: Finding[]; onPick?: (f: Finding) => void; children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const described = [hint && `${id}-hint`, findings.length && `${id}-find`, count && `${id}-count`].filter(Boolean).join(" ") || undefined;
  const over = count && count.n > count.max;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {count && <span id={`${id}-count`} className={cn("text-xs tabular-nums", over ? "font-medium text-danger" : "text-muted-foreground")}>{count.n}/{count.max}{count.unit ? ` ${count.unit}` : ""}</span>}
      </div>
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {cloneElement(children, { id, "aria-describedby": described, "aria-invalid": findings.some((f) => f.blocking) || over || undefined })}
      <FindingList findings={findings} id={`${id}-find`} onPick={onPick} />
    </div>
  );
}

/** One editor step: heading, short intro, fields. */
export function StepSection({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="step-h" className="space-y-5">
      <header>
        <h2 id="step-h" tabIndex={-1} className="text-xl font-semibold outline-none">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{intro}</p>
      </header>
      {children}
    </section>
  );
}
