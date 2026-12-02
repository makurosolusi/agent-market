import { useEffect, useState } from "react";
import { lintAgentMd, type LintReport } from "@/lib/builder.client.ts";
import { agentMdOf, STEP_LABEL, STEP_OF, type BotForm, type Finding, type Step } from "@/lib/builder.form.ts";
import { ghostBtn, primaryBtn } from "@/components/builder.start.tsx";
import { STEP_ICON, Icons } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";

const LINT_DELAY_MS = 400;
const LEAVE_MSG = "Leave the builder? Unsaved changes may be lost.";

/** Server lint + scan of the form's agent.md, debounced; only for signed-in authors (the endpoint needs a session). */
export function useLint(form: BotForm | null, signedIn: boolean, initial: LintReport | null = null) {
  const [lint, setLint] = useState<LintReport | null>(initial);
  const [checking, setChecking] = useState(false);
  const md = form ? agentMdOf(form) : "";
  useEffect(() => {
    if (!form || !signedIn) return;
    setChecking(true);
    const t = setTimeout(() => lintAgentMd(md, form.license).then(setLint, () => setLint(null)).finally(() => setChecking(false)), LINT_DELAY_MS);
    return () => clearTimeout(t);
  }, [md, form?.license, signedIn]);
  return { lint, setLint, checking };
}

/** Confirm before leaving `here` with unsaved changes: tab close/reload, and in-app links (captured before onLinkClick navigates). */
export function useLeaveGuard(dirty: boolean, here: string) {
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (a && new URL(a.href).pathname !== here && !confirm(LEAVE_MSG)) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => { removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [dirty, here]);
}

/** Focus the step heading and keep the current step chip in view whenever the step changes. */
export function useStepFocus(step: Step) {
  useEffect(() => {
    document.getElementById("step-h")?.focus();
    document.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [step]);
}

/** Numbered step chips; a step with a blocking finding says so in words. `labels` renames steps (edit mode: "Review & save"). */
export function StepNav({ steps, step, findings, onGo, labels = STEP_LABEL }: { steps: readonly Step[]; step: Step; findings: Finding[]; onGo: (s: Step) => void; labels?: Record<Step, string> }) {
  return (
    <nav aria-label="Builder steps" className="-mx-4 overflow-x-auto px-4">
      <ol className="flex min-w-max gap-1">
        {steps.map((s, k) => (
          <li key={s}><button type="button" onClick={() => onGo(s)} aria-current={s === step ? "step" : undefined}
            className={cn("inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm", s === step ? "border-ring bg-muted font-medium" : "hover:bg-surface-hover")}>
            <span aria-hidden className="inline-flex size-5 items-center justify-center rounded-full bg-muted text-xs">{k + 1}</span>{(() => { const I = STEP_ICON[s]; return <I aria-hidden className="size-4" />; })()}{labels[s]}
            {findings.some((f) => f.blocking && STEP_OF[f.field] === s) && <span className="text-xs text-danger">· needs fixing</span>}
          </button></li>
        ))}
      </ol>
    </nav>
  );
}

/** Back / Next under a step. */
export function StepFooter({ steps, step, onGo, labels = STEP_LABEL }: { steps: readonly Step[]; step: Step; onGo: (s: Step) => void; labels?: Record<Step, string> }) {
  const i = steps.indexOf(step);
  const next = steps[i + 1];
  return (
    <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
      {i > 0 ? <button type="button" onClick={() => onGo(steps[i - 1]!)} className={ghostBtn}><Icons.back aria-hidden className="size-4" />Back</button> : <span />}
      {next && <button type="button" onClick={() => onGo(next)} className={primaryBtn}>Next: {labels[next]}<Icons.next aria-hidden className="size-4" /></button>}
    </div>
  );
}
