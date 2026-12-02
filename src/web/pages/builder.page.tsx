import { useEffect, useRef, useState } from "react";
import type { Me } from "@/lib/account.client.ts";
import { publishNew, requestDraft } from "@/lib/builder.client.ts";
import {
  agentMdOf, clearSaved, emptyForm, FIELD_OF_ERROR, formFindings, formFromDraft, hintsOf, loadSaved, saveState, STEPS,
  type BuilderState, type BotForm, type FieldKey, type Finding, type Step,
} from "@/lib/builder.form.ts";
import { listingOf } from "@/lib/builder.edit.ts";
import { draftErrorView, type ErrorView } from "@/lib/builder.error.ts";
import { MarketError } from "@/lib/market.client.ts";
import { isAdmin } from "@/components/require.role.tsx";
import { ghostBtn, StartStep } from "@/components/builder.start.tsx";
import { StepFooter, StepNav, useLeaveGuard, useLint, useStepFocus } from "@/components/builder.steps.tsx";
import { SECTIONS } from "@/components/builder.sections.tsx";
import { blockingCount, PublishAction, Published, ReviewSection } from "@/components/builder.review.tsx";
import { BuilderPreview } from "@/components/builder.preview.tsx";
import { cn } from "@/lib/cn.ts";
import { Icons } from "@/lib/icons.ts";

const fresh = (): BuilderState => ({ step: "start", start: { goal: "", category: "", tone: "", access: "" }, form: null });
const store = () => (typeof localStorage === "undefined" ? undefined : localStorage);

/** Create a bot: build with AI or manually, edit Identity / Job / Instructions / Tools with a live market preview, then review and publish. Anyone may explore; drafting with AI and publishing need sign-in. */
export function BuilderPage({ me }: { me: Me | null }) {
  const signedIn = me !== null;
  const [saved] = useState(() => loadSaved(store()));
  const [st, setSt] = useState<BuilderState>(() => saved ?? fresh());
  const [restored, setRestored] = useState(saved !== null && (saved.form !== null || saved.start.goal !== ""));
  const [errView, setErrView] = useState<ErrorView | null>(null);
  const draftAc = useRef<AbortController | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishErr, setPublishErr] = useState<{ message: string; field?: FieldKey } | null>(null);
  const [done, setDone] = useState<{ id: string; status: string } | null>(null);
  const { form, step } = st;
  const dirty = !done && (form !== null || st.start.goal.trim() !== "");

  useEffect(() => { if (done) clearSaved(store()); else if (dirty) saveState(store(), st); }, [st, done, dirty]);

  useLeaveGuard(dirty, "/build");
  const { lint, setLint, checking } = useLint(form, signedIn);
  useStepFocus(step);
  const md = form ? agentMdOf(form) : "";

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
      setDone(await publishNew({ slug: form.slug, ...listingOf(form) }, md));
    } catch (e) {
      const field = e instanceof MarketError ? FIELD_OF_ERROR[e.field ?? ""] : undefined;
      setPublishErr({ message: (e as Error).message, field });
    } finally {
      setPublishing(false);
    }
  };
  const startOver = () => { clearSaved(store()); setSt(fresh()); setLint(null); setDone(null); setRestored(false); setErrView(null); };

  if (done) return <Published id={done.id} status={done.status} onAnother={startOver} />;

  const findings: Finding[] = !form ? [] : [
    ...formFindings(form, lint, signedIn),
    ...(publishErr?.field ? [{ field: publishErr.field, blocking: true, message: publishErr.message }] : []),
  ];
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
      {step === "start" && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          Want a whole team instead?
          <a href="/build/division" className="inline-flex min-h-11 items-center gap-1.5 font-medium text-brand hover:underline"><Icons.build aria-hidden className="size-4" />Build a division</a>
        </p>
      )}
      {form && <StepNav steps={STEPS} step={step} findings={findings} onGo={go} />}
      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          {step === "start" || !form ? (
            <StartStep start={st.start} onChange={(p) => setSt((s) => ({ ...s, start: { ...s.start, ...p } }))} signedIn={signedIn} drafting={drafting} error={errView}
              onDraft={draft} onCancel={cancel} onScratch={() => { cancel(); openForm(form ?? { ...emptyForm(), does: st.start.goal.trim() }); }} />
          ) : Section ? <Section form={form} set={setForm} findings={findings} /> : (
            <ReviewSection findings={findings} checking={signedIn && (checking || !lint)} signedIn={signedIn} quality={lint?.quality ?? null} reviewReasons={lint?.reviewReasons ?? []} onGo={go}>
              <PublishAction signedIn={signedIn} blocking={blockingCount(findings)} checking={signedIn && (checking || !lint)} busy={publishing}
                error={publishErr && !publishErr.field ? publishErr.message : null} onPublish={publish} />
            </ReviewSection>
          )}
          {form && step !== "start" && <StepFooter steps={STEPS} step={step} onGo={go} />}
        </div>
        <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start"><BuilderPreview form={form ?? emptyForm()} handle={me?.handle ?? "you"} /></aside>
      </div>
    </div>
  );
}
