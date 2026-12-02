import { useState } from "react";
import type { AgentDetail } from "../../contract/contract.types.ts";
import { listMyAgents, type Me } from "@/lib/account.client.ts";
import { unarchiveBot } from "@/pages/profile/profile.client.ts";
import { getAgentMd, patchListing, publishVersion } from "@/lib/builder.client.ts";
import { agentMdOf, FIELD_OF_ERROR, formFindings, STEP_LABEL, type BotForm, type FieldKey, type Finding, type Step } from "@/lib/builder.form.ts";
import { BUMP_HINT, BUMPS, bumpVersion, changesOf, formFromAgent, listingOf, type Bump } from "@/lib/builder.edit.ts";
import { getAgent, MarketError } from "@/lib/market.client.ts";
import { agentHref } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { EmptyState, ErrorState, StatusPage } from "@/components/state.views.tsx";
import { isAdmin } from "@/components/require.role.tsx";
import { SECTIONS } from "@/components/builder.sections.tsx";
import { blockingCount, fixLabel, ReviewSection } from "@/components/builder.review.tsx";
import { BuilderPreview } from "@/components/builder.preview.tsx";
import { Field, inputCls } from "@/components/builder.fields.tsx";
import { ghostBtn, primaryBtn } from "@/components/builder.start.tsx";
import { StepFooter, StepNav, useLeaveGuard, useLint, useStepFocus } from "@/components/builder.steps.tsx";

const EDIT_STEPS = ["identity", "job", "instructions", "tools", "review"] as const satisfies readonly Step[];
const CHANGELOG_MAX = 2000;
const EDIT_LABEL = { ...STEP_LABEL, review: "Review & save" };

/** Edit a published bot ("author/slug"): loads its listing and latest agent.md into the builder. Only the author can save; admins may look. */
export function BuilderEditPage({ id, me }: { id: string; me: Me }) {
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const s = useAsync(async (signal) => {
    try {
      const agent = await getAgent(id, signal, undefined, "no-store");
      return { agent, form: formFromAgent(agent, await getAgentMd(id, agent.latestVersion, signal)) };
    } catch (e) {
      // The public detail hides a bot that is not listed yet; the author's own list says whether it is waiting for review.
      if (e instanceof MarketError && e.status === 404 && (await listMyAgents())?.items.some((a) => a.id === id)) return { pending: true as const };
      throw e;
    }
  }, id, retry);
  if (s.state === "loading") return <div role="status" aria-label="Loading bot" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (s.state === "error") {
    if (s.error instanceof MarketError && s.error.code === "deleted") return <StatusPage code={404} title="This bot was deleted" hint={`${id} was deleted and can't be edited. An admin can restore it for 30 days.`} />;
    if (s.error instanceof MarketError && s.error.status === 404) return <StatusPage code={404} title="Bot not found" hint={`There is no bot ${id}.`} />;
    return <ErrorState message={s.error.message} onRetry={() => setRetry((n) => n + 1)} />;
  }
  if ("pending" in s.data) {
    return <EmptyState title="Waiting for review" hint="A moderator checks this bot before it is listed. You can edit it once it is approved; track it under Profile → My bots.">
      <a href="/profile/bots" className={`${ghostBtn} mt-3`}>My bots</a>
    </EmptyState>;
  }
  const own = s.data.agent.author.handle === me.handle;
  if (!own && !isAdmin(me)) return <StatusPage code={403} title="You can't edit this bot" hint="Only its author can change it." />;
  return <EditForm key={retry} agent={s.data.agent} original={s.data.form} own={own} notice={notice} onSaved={(m) => { setNotice(m); setRetry((n) => n + 1); }} />;
}

function EditForm({ agent, original, own, notice, onSaved }: { agent: AgentDetail; original: BotForm; own: boolean; notice: string | null; onSaved: (message: string) => void }) {
  const [form, setForm] = useState(original);
  const [step, setStep] = useState<Step>("identity");
  const [bump, setBump] = useState<Bump>("patch");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ message: string; code?: string; field?: FieldKey } | null>(null);
  const change = changesOf(original, form);
  const dirty = change.listing || change.version;
  const next = bumpVersion(agent.latestVersion, bump);
  useLeaveGuard(dirty, `/build/${agent.id}`);
  useStepFocus(step);
  const { lint, checking } = useLint(form, true);

  const findings: Finding[] = [...formFindings(form, lint, true), ...(err?.field ? [{ field: err.field, blocking: true, message: err.message }] : [])];
  const blocking = blockingCount(findings) + (change.version && !note.trim() ? 1 : 0);
  const Section = step in SECTIONS ? SECTIONS[step as keyof typeof SECTIONS] : null;

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      if (change.listing) await patchListing(agent.id, listingOf(form));
      const v = change.version ? await publishVersion(agent.id, agentMdOf(form), next, note.trim(), form.license) : null;
      onSaved(v ? (v.status === "review" ? `Version ${next} is in review; a moderator checks it before it is listed.` : `Version ${next} is published.`) : "Listing saved.");
    } catch (e) {
      setErr({ message: (e as Error).message, code: e instanceof MarketError ? e.code : undefined, field: e instanceof MarketError ? FIELD_OF_ERROR[e.field ?? ""] : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Edit {agent.title}</h1>
        <a href={agentHref(agent.id)} className="text-sm underline">View in market · v{agent.latestVersion}</a>
      </header>
      {(agent.archivedAt || err?.code === "archived") && <Archived id={agent.id} canAct={own} onDone={() => onSaved("Unarchived. It is listed again and you can publish new versions.")} />}
      {!own && <p role="note" className="rounded-md bg-warn-bg p-3 text-sm text-warn">You are viewing as an admin. Only the author can save changes.</p>}
      {notice && !dirty && <p role="status" className="rounded-md bg-ok-bg p-3 text-sm text-ok">{notice}</p>}
      <StepNav steps={EDIT_STEPS} step={step} findings={findings} onGo={setStep} labels={EDIT_LABEL} />
      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          {Section ? <Section form={form} set={(f) => { setForm(f); setErr(null); }} findings={findings} lockSlug /> : (
            <ReviewSection title="Review & save" findings={findings} checking={checking || !lint} signedIn quality={lint?.quality ?? null} reviewReasons={lint?.reviewReasons ?? []} onGo={setStep}>
              <SaveAction change={change} current={agent.latestVersion} next={next} bump={bump} onBump={setBump} note={note} onNote={setNote}
                blocking={blocking} busy={busy} disabled={!own || checking} error={err && !err.field && err.code !== "archived" ? err.message : null} onSave={save} />
            </ReviewSection>
          )}
          <StepFooter steps={EDIT_STEPS} step={step} onGo={setStep} labels={EDIT_LABEL} />
        </div>
        <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start"><BuilderPreview form={form} handle={agent.author.handle} /></aside>
      </div>
    </div>
  );
}

/** What saving does: listing fields update in place; instructions, tools or the job description publish a new immutable version. */
export function SaveAction({ change, current, next, bump, onBump, note, onNote, blocking, busy, disabled, error, onSave }: {
  change: { listing: boolean; version: boolean }; current: string; next: string; bump: Bump; onBump: (b: Bump) => void; note: string; onNote: (s: string) => void;
  blocking: number; busy: boolean; disabled: boolean; error: string | null; onSave: () => void;
}) {
  return (
    <div className="space-y-4">
      {!change.listing && !change.version && <p className="text-sm text-muted-foreground">No changes yet.</p>}
      {change.listing && <p className="text-sm">Listing changes (name, face, category, tags, license, summary) are saved in place.</p>}
      {change.version && (
        <div className="space-y-3 rounded-xl border p-3">
          <p className="text-sm font-medium">This publishes version {next} <span className="font-normal text-muted-foreground">(now {current}). Published versions never change; people who hired {current} keep it until they update.</span></p>
          <fieldset>
            <legend className="text-sm font-medium">Kind of change</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {BUMPS.map((b) => (
                <label key={b} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-ring has-[:checked]:bg-muted">
                  <input type="radio" name="bump" checked={bump === b} onChange={() => onBump(b)} />
                  <span className="capitalize">{b}</span><span className="text-xs text-muted-foreground">{BUMP_HINT[b]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="What changed" hint="One line shown in the version list." count={{ n: note.length, max: CHANGELOG_MAX }}
            findings={note.trim() ? [] : [{ field: "other", blocking: true, message: "Say what changed in this version." }]}>
            <input value={note} maxLength={CHANGELOG_MAX} onChange={(e) => onNote(e.target.value)} className={inputCls} placeholder="Tighter review steps; drops Bash" />
          </Field>
        </div>
      )}
      {error && <p role="alert" className="rounded-md bg-danger-bg p-3 text-sm text-danger">{error}</p>}
      <button type="button" onClick={onSave} disabled={disabled || busy || blocking > 0 || (!change.listing && !change.version)} className={primaryBtn}>
        {busy ? "Saving…" : blocking ? fixLabel(blocking, "save") : change.version ? `Save and publish ${next}` : "Save changes"}
      </button>
    </div>
  );
}

/** Archived bot: new versions are refused until it is unarchived (listing edits still save). */
export function Archived({ id, canAct, onDone }: { id: string; canAct: boolean; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div role="note" className="flex flex-wrap items-center gap-2 rounded-md bg-warn-bg p-3 text-sm text-warn">
      <span>This bot is archived: hidden from the market and closed to new hires. Unarchive it first to publish a new version.</span>
      {canAct && <button type="button" className="ml-auto min-h-11 rounded-md border border-current px-3 font-medium"
        onClick={() => unarchiveBot(id).then(onDone, (e: Error) => setErr(e.message))}>Unarchive</button>}
      {err && <span role="alert" className="w-full text-danger">{err}</span>}
    </div>
  );
}
