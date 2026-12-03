import { useRef, useState } from "react";
import type { AgentDetail } from "../../contract/contract.types.ts";
import type { Me } from "@/lib/account.client.ts";
import { useAssistant, useOnline } from "@/lib/use.assistant.ts";
import { blockedReason, AssistantChat } from "@/components/assistant.chat.tsx";
import { AssistantComposer, type ComposerHandle } from "@/components/assistant.composer.tsx";
import { AssistantBar } from "@/components/assistant.bar.tsx";
import { DraftCard } from "@/components/draft.card.tsx";
import { ChangeReview } from "@/components/change.review.tsx";
import { blockingCount, Published } from "@/components/builder.review.tsx";
import { useLint } from "@/components/builder.steps.tsx";
import { isAdmin } from "@/components/require.role.tsx";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { publishNew, getMyAgent } from "@/lib/builder.client.ts";
import { agentMdOf, emptyForm, formFindings, localFindings, saveState, type BotForm } from "@/lib/builder.form.ts";
import { bumpVersion, changesOf, formFromAgent, listingOf, saveEdit, type Bump } from "@/lib/builder.edit.ts";
import { MarketError } from "@/lib/market.client.ts";
import { navigate } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { BuildTabs } from "@/components/section.tabs.tsx";
import { Icons } from "@/lib/icons.ts";
import { cn } from "@/lib/cn.ts";

const store = () => (typeof localStorage === "undefined" ? undefined : localStorage);
const isBlank = (f: BotForm) => !f.title && !f.slug && !f.does;

/** `/build` (create) or `/build/{author}/{slug}` (edit): talk to the assistant, watch the bot fill in, publish or accept changes. Signed-out visitors can look around. */
export function AssistantPage({ me, editId }: { me: Me | null; editId?: string }) {
  return editId ? <AssistantEdit me={me} editId={editId} /> : <AssistantView me={me} scope="new" base={emptyForm()} agent={null} />;
}

/** Loads the published bot (listing + latest agent.md) the chat will edit. */
function AssistantEdit({ me, editId }: { me: Me | null; editId: string }) {
  const [retry, setRetry] = useState(0);
  const s = useAsync(async (signal) => {
    const { agent, agentMd } = await getMyAgent(editId, signal);
    return { agent, form: formFromAgent(agent, agentMd) };
  }, editId, retry);
  if (s.state === "loading") return <div role="status" aria-label="Loading" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (s.state === "error") {
    const e = s.error;
    if (e instanceof MarketError && e.code === "deleted") return <StatusPage code={404} title="This bot was deleted" hint={`${editId} was deleted and can't be edited.`} />;
    if (e instanceof MarketError && e.status === 403) return <StatusPage code={403} title="You can't edit this bot" hint="Only its author can change it." />;
    if (e instanceof MarketError && e.status === 404) return <StatusPage code={404} title="Bot not found" hint={`There is no bot ${editId}.`} />;
    return <ErrorState message={e.message} onRetry={() => setRetry((n) => n + 1)} />;
  }
  if (s.data.agent.author.handle !== me?.handle) return <StatusPage code={403} title="You can't edit this bot" hint="Only its author can change it." />;
  return <AssistantView key={retry} me={me} scope={editId} base={s.data.form} agent={s.data.agent} />;
}

function AssistantView({ me, scope, base, agent }: { me: Me | null; scope: string; base: BotForm; agent: AgentDetail | null }) {
  const mode = agent ? "edit" : "create";
  const a = useAssistant({ handle: me?.handle ?? null, scope, mode, base });
  const { state } = a;
  const signedIn = me !== null;
  const online = useOnline();
  const composer = useRef<ComposerHandle>(null);
  const [tab, setTab] = useState<"chat" | "bot">("chat");
  const [seenDraft, setSeenDraft] = useState<number | null>(null);
  const [version, setVersion] = useState(agent?.latestVersion ?? "");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [pubErr, setPubErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState<{ id: string; status: string } | null>(null);

  const blank = isBlank(state.form);
  const { lint, checking } = useLint(blank ? null : state.form, signedIn);
  const findings = lint && !checking ? formFindings(state.form, lint, true) : state.findings.length ? state.findings : blank ? [] : localFindings(state.form);
  const blocking = blockingCount(findings);

  const lastDraft = state.items.findLast((i) => i.kind === "draft")?.id ?? null;
  // Offline has its banner and a blocked cause has its error row in the chat: the composer just turns off, without saying it a third time.
  const locked = !online || blockedReason(state, isAdmin(me)) !== null;

  const send = (text: string, detail?: string) => { setSent(true); a.send(text, detail); };
  const publish = async () => {
    setPublishing(true); setPubErr(null);
    try { setDone(await publishNew({ slug: state.form.slug, ...listingOf(state.form) }, agentMdOf(state.form))); a.clear(emptyForm()); }
    catch (e) { setPubErr((e as Error).message); }
    finally { setPublishing(false); }
  };
  const accept = async (id: number, bump: Bump, note: string) => {
    const item = state.items.find((i) => i.id === id);
    if (item?.kind !== "proposal" || !agent) return;
    const change = changesOf(item.before, item.form);
    const next = bumpVersion(version, bump);
    setSaving(true); setSaveErr(null);
    try {
      setNotice(await saveEdit({ id: agent.id, form: item.form, change, next, note }));
      if (change.version) setVersion(next);
      a.dispatch({ type: "proposal", id, status: "accepted" });
    } catch (e) { setSaveErr((e as Error).message); }
    finally { setSaving(false); }
  };
  const toAdvanced = () => {
    if (agent) return navigate(`/build/${agent.id}?advanced=1`);
    saveState(store(), { step: blank ? "start" : "identity", start: { goal: "", category: "", tone: "", access: "" }, form: blank ? null : state.form });
    navigate("/build/advanced");
  };
  const clearChat = () => { if (!state.items.length || confirm("Clear this conversation? The bot stays as it is.")) a.clear(state.form); };
  const startOver = () => { if (blank || confirm("Start over? This clears the conversation and the bot.")) a.clear(emptyForm()); };

  if (done) return <Published id={done.id} status={done.status} onAnother={() => setDone(null)} />;

  return (
    <div className="flex h-[calc(100dvh-9rem)] min-h-[32rem] flex-col gap-3">
      {!agent && state.items.length === 0 && <BuildTabs active="/build" />}
      <AssistantBar title={state.form.title} edit={agent ? { id: agent.id, version } : null} blocking={blocking} checking={signedIn && checking} busy={state.busy} publishing={publishing}
        canPublish={signedIn && !blank} onPublish={publish} onStartOver={startOver} onAdvanced={toAdvanced} onClearChat={clearChat} />
      {!online && <p role="status" className="flex items-center gap-2 rounded-md bg-warn-bg p-2 text-sm text-warn"><Icons.offline aria-hidden className="size-4" />You are offline. Messages can't be sent until you reconnect.</p>}
      {notice && <p role="status" className="rounded-md bg-ok-bg p-2 text-sm text-ok">{notice}</p>}
      {pubErr && <p role="alert" className="rounded-md bg-danger-bg p-2 text-sm text-danger">{pubErr}</p>}
      <div role="tablist" aria-label="Assistant" className="flex gap-1 rounded-lg bg-muted p-1 lg:hidden">
        {(["chat", "bot"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); if (t === "bot") setSeenDraft(lastDraft); }}
            className={cn("min-h-11 flex-1 rounded-md px-3 text-sm font-medium", tab === t ? "bg-card shadow-sm" : "text-muted-foreground")}>
            {t === "chat" ? "Chat" : <>Bot{lastDraft !== null && lastDraft !== seenDraft && <span aria-hidden> •</span>}</>}
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,44rem)_24rem] lg:justify-center">
        <section aria-label="Chat" className={cn("relative min-h-0 flex-col overflow-hidden rounded-xl border bg-card", tab === "chat" ? "flex" : "hidden lg:flex")}>
          {a.restored && !sent && <p className="border-b px-4 py-2 text-xs text-muted-foreground">Picked up where you left off. <button type="button" onClick={clearChat} className="underline">Clear chat</button></p>}
          <AssistantChat state={state} signedIn={signedIn} admin={isAdmin(me)} offline={!online} canRegenerate={a.canRegenerate} onSend={send} onPrefill={(t) => composer.current?.focus(t)} onRetry={a.regenerate} onNewChat={() => { if (confirm("Start a new chat? The conversation is cleared; your bot draft is kept.")) a.clear(state.form); }} onRegenerate={a.regenerate}
            onUndo={() => a.dispatch({ type: "undo" })}
            renderProposal={(item) => <ChangeReview item={item} current={version} saving={saving} error={saveErr}
              onAccept={(b, n) => accept(item.id, b, n)} onReject={() => a.dispatch({ type: "proposal", id: item.id, status: "rejected" })} onChange={() => composer.current?.focus("Change: ")} />} />
          {tab === "chat" && lastDraft !== null && lastDraft !== seenDraft && (
            <div className="flex justify-center border-t p-2 lg:hidden">
              <button type="button" onClick={() => { setTab("bot"); setSeenDraft(lastDraft); }} className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm text-primary-foreground shadow-md">Bot updated · View</button>
            </div>
          )}
          <AssistantComposer ref={composer} busy={state.busy} signedIn={signedIn} locked={locked} onSend={send} onStop={a.stop}
            placeholder={mode === "edit" ? "What should change?" : undefined} />
        </section>
        <aside aria-label="Bot" className={cn("min-h-0 overflow-y-auto pb-6", tab === "bot" ? "block" : "hidden lg:block")}>
          <DraftCard form={state.form} findings={findings} highlight={state.highlight} checking={signedIn && checking} canUndo={state.undo.length > 0} busy={state.busy}
            onUndo={() => a.dispatch({ type: "undo" })} onAsk={send} handle={me?.handle ?? "you"} />
        </aside>
      </div>
    </div>
  );
}
