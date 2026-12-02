import { useEffect, useRef, useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { lintAgentMd, publishNew, requestDraft, type LintReport } from "@/lib/builder.client.ts";
import {
  agentMdOf, clearSaved, descriptionOf, emptyForm, findingsOf, formFromDraft, hintsOf, loadSaved, localFindings, saveState, STEP_LABEL, STEP_OF, STEPS, tagList,
  type BuilderState, type BotForm, type FieldKey, type Finding, type Step,
} from "@/lib/builder.form.ts";
import { draftErrorView, type ErrorView } from "@/lib/builder.error.ts";
import { MarketError } from "@/lib/market.client.ts";
import { isAdmin } from "@/components/require.role.tsx";
import { ghostBtn, primaryBtn, StartStep } from "@/components/builder.start.tsx";
import { IdentitySection, InstructionsSection, JobSection, ToolsSection } from "@/components/builder.sections.tsx";
import { Published, ReviewSection } from "@/components/builder.review.tsx";
import { BuilderPreview } from "@/components/builder.preview.tsx";
import { cn } from "@/lib/cn.ts";

const LINT_DELAY_MS = 400;
const LEAVE_MSG = "Leave the builder? Your draft stays saved in this browser.";
const fresh = (): BuilderState => ({ step: "start", start: { goal: "", category: "", tone: "", access: "" }, form: null });
const store = () => (typeof localStorage === "undefined" ? undefined : localStorage);
const SECTIONS = { identity: IdentitySection, job: JobSection, instructions: InstructionsSection, tools: ToolsSection } as const;

/** Create a bot: build with AI or manually, edit Identity / Job / Instructions / Tools with a live market preview, then review and publish. Anyone may explore; drafting with AI and publishing need sign-in. */
export function BuilderPage({ me }: { me: Me | null }) {
  const signedIn = me !== null;
  const [saved] = useState(() => loadSaved(store()));
  const [st, setSt] = useState<BuilderState>(() => saved ?? fresh());
  const [restored, setRestored] = useState(saved !== null && (saved.form !== null || saved.start.goal !== ""));
  const [errView, setErrView] = useState<ErrorView | null>(null);
  const draftAc = useRef<AbortController | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [lint, setLint] = useState<LintReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishErr, setPublishErr] = useState<{ message: string; field?: FieldKey } | null>(null);
  const [done, setDone] = useState<{ id: string; status: string } | null>(null);
  const { form, step } = st;
  const dirty = !done && (form !== null || st.start.goal.trim() !== "");

  useEffect(() => { if (done) clearSaved(store()); else if (dirty) saveState(store(), st); }, [st, done, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    // In-app links (handled by onLinkClick) skip beforeunload, so ask here; capture runs first and can cancel the navigation.
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (a && new URL(a.href).pathname !== "/build" && !confirm(LEAVE_MSG)) { e.preventDefault(); e.stopPropagation(); }
    };
    addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => { removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [dirty]);

  const md = form ? agentMdOf(form) : "";
  useEffect(() => {
    if (!form || !signedIn) return;
    setChecking(true);
    const t = setTimeout(() => lintAgentMd(md, form.license).then(setLint, () => setLint(null)).finally(() => setChecking(false)), LINT_DELAY_MS);
    return () => clearTimeout(t);
  }, [md, form?.license, signedIn]);

  useEffect(() => {
    document.getElementById("step-h")?.focus();
    document.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [step]);

  const go = (s: Step) => setSt((p) => ({ ...p, step: s }));
  const setForm = (f: BotForm) => { setSt((p) => ({ ...p, form: f })); setPublishErr(null); };
  const openForm = (f: BotForm) => { setErrView(null); setSt((p) => ({ ...p, form: f, step: "identity" })); };

  const draft = async () => {
    draftAc.current?.abort();
    const ac = (draftAc.current = new AbortController());
    setDrafting(true); setErrView(null);
    try {
      const r = await requestDraft(st.start.goal, hintsOf(st.start), ac.signal);
      setLint(r.findings);
      openForm(formFromDraft(r.draft));
    } catch (e) {
      if (!ac.signal.aborted) setErrView(draftErrorView(e as Error, isAdmin(me)));
    } finally {
      if (draftAc.current === ac) setDrafting(false);
    }
  };
  const cancel = () => { draftAc.current?.abort(); setDrafting(false); };

  const publish = async () => {
    if (!form) return;
    setPublishing(true); setPublishErr(null);
    try {
      const iconRef = form.icon.kind === "png" ? form.icon.sha256 : `${form.icon.name}:${form.icon.color}`;
      setDone(await publishNew({ slug: form.slug, title: form.title || form.slug, summary: descriptionOf(form).slice(0, 280), category: form.category, tags: tagList(form.tags), license: form.license, iconKind: form.icon.kind, iconRef }, md));
    } catch (e) {
      const field = e instanceof MarketError ? (({ slug: "slug", name: "slug", license: "license", tools: "tools", description: "description" }) as Record<string, FieldKey>)[e.field ?? ""] : undefined;
      setPublishErr({ message: (e as Error).message, field });
    } finally {
      setPublishing(false);
    }
  };
  const startOver = () => { clearSaved(store()); setSt(fresh()); setLint(null); setDone(null); setRestored(false); setErrView(null); };

  if (done) return <Published id={done.id} status={done.status} onAnother={startOver} />;

  const findings: Finding[] = !form ? [] : [
    ...(signedIn && lint ? [...findingsOf(lint), ...localFindings(form).filter((f) => !f.blocking)] : localFindings(form)),
    ...(publishErr?.field ? [{ field: publishErr.field, blocking: true, message: publishErr.message }] : []),
  ];
  const i = STEPS.indexOf(step);
  const Section = step in SECTIONS ? SECTIONS[step as keyof typeof SECTIONS] : null;

  return (
    <div className="space-y-4">
      {restored && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm">
          <span>Restored your unsaved bot from {new Date(saved!.savedAt).toLocaleString()}.</span>
          <button type="button" onClick={() => setRestored(false)} className={cn(ghostBtn, "ml-auto")}>Keep editing</button>
          <button type="button" onClick={startOver} className={ghostBtn}>Discard and start over</button>
        </div>
      )}
      {form && (
        <nav aria-label="Builder steps" className="-mx-4 overflow-x-auto px-4">
          <ol className="flex min-w-max gap-1">
            {STEPS.map((s, k) => {
              const bad = findings.some((f) => f.blocking && STEP_OF[f.field] === s);
              return (
                <li key={s}><button type="button" onClick={() => go(s)} aria-current={s === step ? "step" : undefined}
                  className={cn("inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm", s === step ? "border-ring bg-muted font-medium" : "hover:bg-surface-hover")}>
                  <span aria-hidden className="inline-flex size-5 items-center justify-center rounded-full bg-muted text-xs">{k + 1}</span>{STEP_LABEL[s]}
                  {bad && <span className="text-xs text-danger">· needs fixing</span>}
                </button></li>
              );
            })}
          </ol>
        </nav>
      )}
      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          {step === "start" || !form ? (
            <StartStep start={st.start} onChange={(p) => setSt((s) => ({ ...s, start: { ...s.start, ...p } }))} signedIn={signedIn} drafting={drafting} error={errView}
              onDraft={draft} onCancel={cancel} onScratch={() => { cancel(); openForm(form ?? { ...emptyForm(), does: st.start.goal.trim() }); }} />
          ) : Section ? <Section form={form} set={setForm} findings={findings} /> : (
            <ReviewSection findings={findings} checking={signedIn && (checking || !lint)} signedIn={signedIn} quality={lint?.quality ?? null} reviewReasons={lint?.reviewReasons ?? []}
              publishing={publishing} publishError={publishErr && !publishErr.field ? publishErr.message : null} onGo={go} onPublish={publish} />
          )}
          {form && step !== "start" && (
            <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
              <button type="button" onClick={() => go(STEPS[i - 1]!)} className={ghostBtn}>Back</button>
              {step !== "review" && <button type="button" onClick={() => go(STEPS[i + 1]!)} className={primaryBtn}>Next: {STEP_LABEL[STEPS[i + 1]!]}</button>}
            </div>
          )}
        </div>
        <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start"><BuilderPreview form={form ?? emptyForm()} handle={me?.handle ?? "you"} /></aside>
      </div>
    </div>
  );
}
