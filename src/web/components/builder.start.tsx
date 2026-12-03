import { useState } from "react";
import { MessagesSquare, PencilLine, Sparkles } from "lucide-react";
import { Icons } from "@/lib/icons.ts";
import { ACCESS, EXAMPLES, GOAL_MAX, TONES, type StartInput } from "@/lib/builder.form.ts";
import type { ErrorView } from "@/lib/builder.error.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { loginHref } from "@/lib/path.route.ts";
import { Field, inputCls, StepSection } from "@/components/builder.fields.tsx";

export type StartMode = "ai" | "manual";
const MODES: { id: StartMode; label: string; hint: string; Icon: typeof Sparkles }[] = [
  { id: "ai", label: "Quick AI draft", hint: "Describe the job once; the AI drafts every section and you review it here.", Icon: Sparkles },
  { id: "manual", label: "Build manually", hint: "Start from an empty guided editor and fill in each section yourself.", Icon: PencilLine },
];
export const btn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium disabled:opacity-50";
export const primaryBtn = `${btn} bg-primary text-primary-foreground`;
export const ghostBtn = `${btn} border hover:bg-surface-hover`;

/** Plain-language failure with the server's message and the next actions (retry, manual editor, sign in, admin settings). */
export function DraftError({ view, onRetry, onManual }: { view: ErrorView; onRetry: () => void; onManual: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-danger/30 bg-danger-bg p-4 text-danger">
      <p className="flex items-center gap-2 font-medium"><Icons.error aria-hidden className="size-4 shrink-0" />{view.title}</p>
      <p className="mt-1 text-sm break-words">{view.message}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {view.signIn && <a href={loginHref("/build")} className={`${btn} bg-danger text-danger-bg`}><Icons.signIn aria-hidden className="size-4" />Sign in</a>}
        {view.retry && <button type="button" onClick={onRetry} className={`${btn} border border-current`}><Icons.retry aria-hidden className="size-4" />Try again</button>}
        {view.manual && <button type="button" onClick={onManual} className={`${btn} border border-current`}>Build manually instead</button>}
        {view.settings && <a href="/admin/settings" className={`${btn} underline`}>Open Admin → Settings</a>}
      </div>
    </div>
  );
}

/** Drafting in progress: skeleton of the result, expected wait, cancel or switch to the manual editor. */
export function Drafting({ onCancel, onManual }: { onCancel: () => void; onManual: () => void }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Drafting… usually 10–20 s</p>
        <span className="flex flex-wrap gap-2">
          <button type="button" onClick={onManual} className={ghostBtn}>Build manually instead</button>
          <button type="button" onClick={onCancel} className={ghostBtn}>Cancel</button>
        </span>
      </div>
      <div aria-hidden className="space-y-2">
        <div className="flex items-center gap-3"><div className="size-12 animate-pulse rounded-lg bg-muted" /><div className="h-4 w-40 animate-pulse rounded bg-muted" /></div>
        <div className="h-3 w-full animate-pulse rounded bg-muted" /><div className="h-3 w-5/6 animate-pulse rounded bg-muted" /><div className="h-24 animate-pulse rounded bg-muted" />
      </div>
    </div>
  );
}

/** Step 1: two ways in, Build with AI or Build manually; both lead to the same editor. AI drafting needs sign-in; the manual editor does not. */
export function StartStep({ start, onChange, signedIn, drafting, error, onDraft, onCancel, onScratch, initialMode = "ai" }: {
  start: StartInput; onChange: (p: Partial<StartInput>) => void; signedIn: boolean; drafting: boolean; error: ErrorView | null;
  onDraft: () => void; onCancel: () => void; onScratch: () => void; initialMode?: StartMode;
}) {
  const [mode, setMode] = useState<StartMode>(initialMode);
  const short = start.goal.trim().length < 10;
  return (
    <StepSection title="Create a bot" intro="A bot is a Claude Code agent people hire from the market. Pick how to start; either way you can edit every section before publishing.">
      <a href="/build" className="flex gap-3 rounded-xl border border-ring bg-card p-4 hover:bg-surface-hover">
        <MessagesSquare aria-hidden className="mt-0.5 size-6 shrink-0 text-brand" />
        <span><span className="block font-semibold">Build with AI</span><span className="mt-0.5 block text-sm text-muted-foreground">Chat with the assistant: it asks what it needs, fills in the bot as you talk, and you can still change anything by hand.</span></span>
      </a>
      <div role="radiogroup" aria-label="How to build" className="grid gap-3 sm:grid-cols-2">
        {MODES.map(({ id, label, hint, Icon }) => (
          <label key={id} className="flex cursor-pointer gap-3 rounded-xl border bg-card p-4 has-[:checked]:border-ring has-[:checked]:ring-2 has-[:checked]:ring-ring has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
            <input type="radio" name="start-mode" className="sr-only" checked={mode === id} onChange={() => setMode(id)} />
            <Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-brand" />
            <span><span className="block font-semibold">{label}</span><span className="mt-0.5 block text-sm text-muted-foreground">{hint}</span></span>
          </label>
        ))}
      </div>

      {mode === "ai" && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!short) onDraft(); }}>
          <Field label="What should the bot do?" hint="One or two sentences: the job, the input it works on, what it hands back." count={{ n: start.goal.length, max: GOAL_MAX }}>
            <textarea rows={4} maxLength={GOAL_MAX} value={start.goal} onChange={(e) => onChange({ goal: e.target.value })} className={`${inputCls} py-2`}
              placeholder={"e.g. Review TypeScript pull requests for bugs and missing tests, and report findings by severity"} />
          </Field>
          <div>
            <p id="examples-l" className="text-xs text-muted-foreground">Or try an example:</p>
            <ul aria-labelledby="examples-l" className="mt-1 flex flex-wrap gap-2">
              {EXAMPLES.map((x) => (
                <li key={x}><button type="button" data-example={x} onClick={() => onChange({ goal: x })} aria-pressed={start.goal === x}
                  className="min-h-11 rounded-full border px-3 text-left text-sm hover:bg-surface-hover aria-pressed:border-ring aria-pressed:bg-muted">{x}</button></li>
              ))}
            </ul>
          </div>
          <details className="rounded-xl border p-3">
            <summary className="min-h-8 cursor-pointer text-sm font-medium">Guide the draft (optional)</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Category"><select value={start.category} onChange={(e) => onChange({ category: e.target.value })} className={inputCls}>
                <option value="">Let the AI choose</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field label="Tone"><select value={start.tone} onChange={(e) => onChange({ tone: e.target.value })} className={inputCls}>
                {TONES.map((t) => <option key={t} value={t}>{t || "Neutral"}</option>)}</select></Field>
              <Field label="Tools allowed"><select value={start.access} onChange={(e) => onChange({ access: e.target.value })} className={inputCls}>
                {Object.entries(ACCESS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            </div>
          </details>
          {drafting ? null : signedIn
            ? <button disabled={short} className={primaryBtn}><Sparkles aria-hidden className="size-4" />Draft with AI</button>
            : <p className="flex flex-wrap items-center gap-3 text-sm"><a href={loginHref("/build")} className={primaryBtn}><Icons.signIn aria-hidden className="size-4" />Sign in to draft with AI</a>
                <span className="text-muted-foreground">Your text is kept. Building manually works without signing in.</span></p>}
        </form>
      )}

      {mode === "manual" && (
        <div className="rounded-xl border bg-card p-4">
          <p className="text-sm">You will name the bot, describe its job, write its instructions and pick its tools. The preview updates as you type.</p>
          <button type="button" onClick={onScratch} className={`${primaryBtn} mt-3`}><Icons.edit aria-hidden className="size-4" />Open the editor</button>
        </div>
      )}
      {drafting && <Drafting onCancel={onCancel} onManual={onScratch} />}
      {error && <DraftError view={error} onRetry={onDraft} onManual={onScratch} />}
    </StepSection>
  );
}
