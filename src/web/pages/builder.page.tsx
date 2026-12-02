import { useEffect, useState } from "react";
import type { AgentIcon as Icon } from "../../contract/contract.types.ts";
import { buildAgentMd, type Draft } from "../../builder/builder.service.ts";
import { DEFAULT_BOT } from "../../icons/icon.curated.ts";
import { KNOWN_TOOLS } from "../../publish/agent.lint.ts";
import { IconPicker } from "@/components/icon.picker.tsx";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { ErrorState } from "@/components/state.views.tsx";
import { LOGIN_PATH } from "@/components/app.header.tsx";
import { lintAgentMd, publishNew, requestDraft, type LintReport } from "@/lib/builder.client.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { agentHref } from "@/lib/hash.route.ts";
import { MarketError } from "@/lib/market.client.ts";

const LINT_DELAY_MS = 400;
const field = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Builder: describe a goal, get an AI draft, edit every field with live lint, then publish version 1.0.0. */
export function BuilderPage() {
  const [goal, setGoal] = useState("");
  const [hints, setHints] = useState("");
  const [d, setD] = useState<Draft | null>(null);
  const [icon, setIcon] = useState<Icon>({ kind: "bot", ...DEFAULT_BOT });
  const [license, setLicense] = useState("MIT");
  const [lint, setLint] = useState<LintReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<MarketError | Error | null>(null);
  const [done, setDone] = useState<{ id: string; status: string } | null>(null);

  const md = d ? buildAgentMd(d.name, d.description, d.tools.map((t) => t.name), d.prompt) : "";
  useEffect(() => {
    if (!d) return;
    const t = setTimeout(() => { lintAgentMd(md, license).then(setLint, () => setLint(null)); }, LINT_DELAY_MS);
    return () => clearTimeout(t);
  }, [md, license, d !== null]);

  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr(e as Error); } finally { setBusy(false); } };
  const set = (p: Partial<Draft>) => d && setD({ ...d, ...p });
  const iconRef = icon.kind === "png" ? icon.sha256 : `${icon.name}:${icon.color}`;
  const signIn = err instanceof MarketError && err.status === 401;

  if (done) return <p role="status" className="max-w-xl">Published as <a className="underline" href={agentHref(done.id)}>{done.id}</a>. {done.status === "review" ? "It is waiting in the review queue." : "It is listed."}</p>;

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Build an agent</h1>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
        const r = await requestDraft(goal, hints);
        setD(r.draft); setLint(r.findings); setIcon({ kind: "bot", name: r.draft.icon.name as never, color: r.draft.icon.color as never });
      }); }}>
        <label className="block text-sm font-medium">What should the agent do?
          <textarea required minLength={10} maxLength={2000} rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} className={`${field} py-2 font-normal`} placeholder="Reviews React components for accessibility" />
        </label>
        <label className="block text-sm font-medium">Hints (optional)
          <input value={hints} maxLength={1000} onChange={(e) => setHints(e.target.value)} className={`${field} font-normal`} />
        </label>
        <button disabled={busy} className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy && !d ? "Drafting…" : d ? "Draft again" : "Draft with AI"}</button>
      </form>
      {err && (signIn ? <p role="alert">Please <a className="underline" href={LOGIN_PATH}>sign in</a> to use the builder.</p> : <ErrorState message={err.message} />)}

      {d && (
        <section className="space-y-4" aria-label="Draft">
          <div className="flex items-center gap-3"><AgentIcon icon={icon} size={48} title={d.name} /><h2 className="text-lg font-semibold">{d.name || "Untitled"}</h2></div>
          <label className="block text-sm font-medium">Name<input value={d.name} onChange={(e) => set({ name: e.target.value })} className={`${field} font-normal`} /></label>
          <label className="block text-sm font-medium">Description (use when / not for)<textarea rows={3} value={d.description} onChange={(e) => set({ description: e.target.value })} className={`${field} py-2 font-normal`} /></label>
          <label className="block text-sm font-medium">Prompt<textarea rows={14} value={d.prompt} onChange={(e) => set({ prompt: e.target.value })} className={`${field} py-2 font-mono font-normal`} /></label>
          <fieldset><legend className="text-sm font-medium">Tools (least privilege)</legend>
            <div className="mt-1 flex flex-wrap gap-x-4">
              {KNOWN_TOOLS.map((t) => {
                const on = d.tools.some((x) => x.name === t);
                return <label key={t} className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={on} onChange={() => set({ tools: on ? d.tools.filter((x) => x.name !== t) : [...d.tools, { name: t, reason: "" }] })} />{t}</label>;
              })}
            </div>
            {d.tools.filter((t) => t.reason).map((t) => <p key={t.name} className="text-xs text-muted-foreground">{t.name}: {t.reason}</p>)}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-medium">Category<select value={d.category} onChange={(e) => set({ category: e.target.value })} className={`${field} font-normal`}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="block text-sm font-medium">Tags (comma separated)<input value={d.tags.join(", ")} onChange={(e) => set({ tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10) })} className={`${field} font-normal`} /></label>
            <label className="block text-sm font-medium">License (SPDX)<input value={license} onChange={(e) => setLicense(e.target.value)} className={`${field} font-normal`} /></label>
          </div>
          <IconPicker value={icon} onChange={setIcon} />

          <div aria-live="polite" className="rounded-xl border p-4 text-sm">
            <p className="font-medium">Lint and safety scan{lint?.quality != null && ` · quality ${lint.quality}`}</p>
            {!lint ? <p className="text-muted-foreground">Checking…</p> : (
              <ul className="mt-2 space-y-1">
                {lint.issues.map((i, k) => <li key={`l${k}`} className="text-danger">Fix: {i.message}{i.line ? ` (line ${i.line})` : ""}</li>)}
                {lint.scan.findings.map((f, k) => <li key={`s${k}`} className={f.severity === "block" ? "text-danger" : ""}>{f.severity}: {f.message} (line {f.line})</li>)}
                {lint.ok && !lint.scan.findings.length && <li>No problems found.</li>}
              </ul>
            )}
          </div>
          <button type="button" disabled={busy || !lint?.ok}
            onClick={() => run(async () => setDone(await publishNew({ slug: d.name, title: d.name, summary: d.description.slice(0, 280), category: d.category, tags: d.tags, license, iconKind: icon.kind, iconRef }, md)))}
            className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">Publish</button>
        </section>
      )}
    </div>
  );
}
