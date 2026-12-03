import { useState, type ReactNode } from "react";
import { FIELD_LABEL } from "@/lib/assistant.fields.ts";
import { descriptionOf, type BotForm, type Finding } from "@/lib/builder.form.ts";
import { Icons } from "@/lib/icons.ts";
import { toolRisk } from "@/lib/tool.risk.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { BuilderPreview } from "@/components/builder.preview.tsx";
import { RiskBadge } from "@/components/risk.badge.tsx";
import { btn } from "@/components/builder.start.tsx";
import { cn } from "@/lib/cn.ts";

/** A finding in everyday words: the technical "(line 12)" suffix is left for Show details. */
export const plainFinding = (f: Finding) => f.message.replace(/\s*\(line \d+\)\s*$/, "");
/** First sentence, cut to a chat-bubble length. */
const shortTitle = (m: string) => { const t = m.split(/(?<=[.!?])\s/)[0]!.replace(/[.]$/, ""); return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t; };
const TITLE_MAX = 80;
const isBlank = (f: BotForm) => !f.title && !f.slug && !f.does;

/** A labelled value on the card; changed ones carry a "Changed" tag as well as a ring, so the colour is never the only cue. */
function Row({ label, field, hot, children }: { label: string; field: string; hot: string[]; children: ReactNode }) {
  const on = hot.includes(field);
  return (
    <div data-field={field} className={cn("rounded-lg border border-transparent p-2 transition-colors motion-reduce:transition-none", on && "border-ring bg-muted")}>
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">{label}{on && <span className="rounded bg-brand px-1.5 text-[0.7rem] text-primary-foreground">Changed</span>}</p>
      <div className="mt-0.5 text-sm break-words">{children}</div>
    </div>
  );
}

/** Plain-language findings with "Ask assistant to fix" next to each; blocking ones first. */
export function FindingsPanel({ findings, checking, onAsk, disabled }: { findings: Finding[]; checking: boolean; onAsk: (text: string, detail?: string) => void; disabled: boolean }) {
  const sorted = [...findings].sort((a, b) => Number(b.blocking) - Number(a.blocking));
  return (
    <section aria-label="Checks" className="space-y-2">
      <h3 className="text-sm font-semibold">Checks</h3>
      {checking && <p className="text-xs text-muted-foreground">Checking…</p>}
      {!checking && !sorted.length && <p className="flex items-center gap-2 text-sm text-ok"><Icons.published aria-hidden className="size-4" />No problems found.</p>}
      <ul className="space-y-2">
        {sorted.map((f, i) => (
          <li key={i} className={cn("rounded-lg p-2 text-sm", f.blocking ? "bg-danger-bg text-danger" : "bg-warn-bg text-warn")}>
            <p className="flex items-start gap-1.5">{f.blocking ? <Icons.error aria-hidden className="mt-0.5 size-4 shrink-0" /> : <Icons.warning aria-hidden className="mt-0.5 size-4 shrink-0" />}
              <span><span className="font-medium">{f.blocking ? "Must fix: " : "Worth a look: "}</span>{plainFinding(f)}</span></p>
            <button type="button" disabled={disabled} onClick={() => onAsk(`Please fix: ${shortTitle(plainFinding(f))}`, `Checker detail (${f.field}${f.line ? `, line ${f.line}` : ""}, ${f.blocking ? "must fix" : "review"}): ${f.message}`)} className={cn(btn, "mt-1 min-h-11 border border-current text-sm")}><Icons.assist aria-hidden className="size-4" />Ask assistant to fix</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The bot as it stands: name, job, what it can do in plain words, checks, and the technical fields behind "Show details". */
export function BotSummary({ form, findings, highlight, checking, canUndo, busy, onUndo, onAsk }: {
  form: BotForm; findings: Finding[]; highlight: string[]; checking: boolean; canUndo: boolean; busy: boolean; onUndo: () => void; onAsk: (text: string, detail?: string) => void;
}) {
  const [details, setDetails] = useState(false);
  if (isBlank(form)) {
    return <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground"><Icons.assist aria-hidden className="mx-auto mb-2 size-6" />Your bot appears here as we talk.</div>;
  }
  const tools = form.tools.map((t) => t.name);
  const desc = descriptionOf(form);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <AgentIcon icon={form.icon} size={48} title={form.title || form.slug} />
        <div className="min-w-0 flex-1"><p className="truncate font-semibold">{form.title || form.slug}</p><p className="truncate text-xs text-muted-foreground">{form.category}</p></div>
        {canUndo && <button type="button" onClick={onUndo} disabled={busy} className={cn(btn, "border text-sm hover:bg-surface-hover")}><Icons.undo aria-hidden className="size-4" />Undo</button>}
      </div>
      <Row label={FIELD_LABEL.does!} field="does" hot={highlight}>{desc || "Not set yet"}</Row>
      <Row label="What it can do" field="tools" hot={highlight}>
        {tools.length ? (
          <>
            <p>{[...new Set(tools.map((t) => toolRisk(t).label))].join(" · ")}</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">{tools.map((t) => <RiskBadge key={t} tool={t} />)}</ul>
          </>
        ) : "No tools yet"}
      </Row>
      <FindingsPanel findings={findings} checking={checking} onAsk={onAsk} disabled={busy} />
      <button type="button" aria-expanded={details} onClick={() => setDetails(!details)} className={cn(btn, "min-h-11 px-0 text-sm underline")}>{details ? "Hide details" : "Show details"}</button>
      {details && (
        <div className="space-y-2">
          <Row label={FIELD_LABEL.slug!} field="slug" hot={highlight}><code>{form.slug || "-"}</code></Row>
          <Row label={FIELD_LABEL.tags!} field="tags" hot={highlight}>{form.tags || "None"}</Row>
          <Row label={FIELD_LABEL.license!} field="license" hot={highlight}>{form.license}</Row>
          <Row label={FIELD_LABEL.prompt!} field="prompt" hot={highlight}><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono text-xs">{form.prompt}</pre></Row>
          {findings.length > 0 && <ul className="space-y-1 text-xs text-muted-foreground">{findings.map((f, i) => <li key={i}>{f.field}: {f.message}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

/** Side card: the bot summary and the market preview as two tabs. */
export function DraftCard(props: Parameters<typeof BotSummary>[0] & { handle: string }) {
  const [tab, setTab] = useState<"bot" | "preview">("bot");
  const tabs = [["bot", "Bot"], ["preview", "Preview"]] as const;
  return (
    <section aria-label="Your bot" className="space-y-3">
      <div role="tablist" aria-label="Bot view" className="flex gap-1 rounded-lg bg-muted p-1">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`card-tab-${id}`} aria-selected={tab === id} aria-controls="card-panel" onClick={() => setTab(id)}
            className={cn("min-h-11 flex-1 rounded-md px-3 text-sm font-medium", tab === id ? "bg-card shadow-sm" : "text-muted-foreground")}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="card-panel" aria-labelledby={`card-tab-${tab}`}>
        {tab === "bot" ? <BotSummary {...props} /> : <BuilderPreview form={props.form} handle={props.handle} />}
      </div>
    </section>
  );
}
