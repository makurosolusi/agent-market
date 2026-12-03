import { useState } from "react";
import { GripVertical, Replace } from "lucide-react";
import { PACK_MEMBERS_MAX } from "../../contract/contract.pack.ts";
import { Icons } from "@/lib/icons.ts";
import { getAgent } from "@/lib/market.client.ts";
import { moveMember, reorderMember, type DraftMember } from "@/lib/packs.form.ts";
import { useAsync } from "@/lib/use.async.ts";
import { cn } from "@/lib/cn.ts";
import { MEMBER_CHIP, MemberChip } from "@/components/pack.members.tsx";
import { RiskChip } from "@/components/risk.badge.tsx";
import { ConfirmDialog, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";

const iconBtn = "inline-flex size-11 items-center justify-center rounded-md border hover:bg-surface-hover disabled:opacity-40";

/** Version choices of a member: its known list, widened with the market's version list for public bots. */
function VersionSelect({ m, onVersion }: { m: DraftMember; onVersion: (v: string) => void }) {
  const r = useAsync(async () => (await getAgent(m.id)).versions.filter((v) => !v.yanked).map((v) => v.version), `versions:${m.id}`);
  const options = r.state === "ready" && r.data.length ? r.data : m.versions;
  const all = options.includes(m.version) ? options : [m.version, ...options];
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      <span className="sr-only">Version of {m.title}</span>
      <select value={m.version} onChange={(e) => onVersion(e.target.value)} className="min-h-11 rounded-md border border-input bg-background px-2 font-mono text-sm text-foreground">
        {all.map((v) => <option key={v} value={v}>v{v}{v === all[0] ? " (latest)" : ""}</option>)}
      </select>
    </label>
  );
}

/**
 * The roster being edited: order matters (it is the order members appear in the division). Each row picks a version, moves (drag the handle, or the
 * up/down buttons from the keyboard), is removed after a confirm, and, when archived or withdrawn, says so and offers Replace.
 */
export function PackRoster({ members, onChange, onReplace, replacingId }: { members: DraftMember[]; onChange: (m: DraftMember[]) => void; onReplace?: (m: DraftMember) => void; replacingId?: string | null }) {
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const [said, setSaid] = useState("");
  const set = (i: number, patch: Partial<DraftMember>) => onChange(members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const move = (i: number, by: -1 | 1) => { onChange(moveMember(members, i, by)); setSaid(`${members[i]!.title} moved to position ${i + by + 1} of ${members.length}`); };
  const askRemove = (m: DraftMember) => setConfirm({
    title: `Remove ${m.title}?`, body: "It leaves this division when you save the change. The bot itself is not touched, and you can add it back before saving.",
    confirmLabel: "Remove from division", danger: true, onConfirm: () => { onChange(members.filter((x) => x.id !== m.id)); setSaid(`${m.title} removed`); },
  });
  const drop = (to: number) => {
    if (drag) { onChange(reorderMember(members, drag.from, to)); setSaid(`${members[drag.from]!.title} moved to position ${to + 1} of ${members.length}`); }
    setDrag(null);
  };
  return (
    <section aria-labelledby="roster-h" className="space-y-2">
      <h3 id="roster-h" className="flex items-baseline gap-2 font-semibold">Roster <span className="text-sm font-normal text-muted-foreground tabular-nums">{members.length}/{PACK_MEMBERS_MAX}</span></h3>
      <p role="status" className="sr-only">{said}</p>
      {members.length === 0
        ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">No bots yet. Search below and add the bots this division needs.</p>
        : (
          <ol className="divide-y rounded-xl border bg-card">
            {members.map((m, i) => (
              <li key={m.id} draggable onDragStart={() => setDrag({ from: i, over: i })} onDragEnd={() => setDrag(null)}
                onDragOver={(e) => { e.preventDefault(); if (drag && drag.over !== i) setDrag({ ...drag, over: i }); }} onDrop={(e) => { e.preventDefault(); drop(i); }}
                className={cn("space-y-2 p-3", drag?.from === i && "opacity-50", drag && drag.over === i && drag.from !== i && "bg-surface-hover", replacingId === m.id && "bg-muted", m.status === "withdrawn" && "bg-danger-bg/30")}>
                <div className="flex flex-wrap items-center gap-2">
                  <GripVertical aria-hidden className="size-4 shrink-0 cursor-grab text-muted-foreground" />
                  <span className="w-6 text-center text-sm text-muted-foreground tabular-nums">{i + 1}</span>
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium"><span className="min-w-0 truncate">{m.title}</span>{m.status && m.status !== "ok" && <MemberChip status={m.status} />}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground">@{m.id}</p>
                  </div>
                  <VersionSelect m={m} onVersion={(v) => set(i, { version: v })} />
                  <button type="button" className={iconBtn} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${m.title} up`}><Icons.sortAsc aria-hidden className="size-4" /></button>
                  <button type="button" className={iconBtn} disabled={i === members.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${m.title} down`}><Icons.sortDesc aria-hidden className="size-4" /></button>
                  <button type="button" className={iconBtn} onClick={() => askRemove(m)} aria-label={`Remove ${m.title}`}><Icons.delete aria-hidden className="size-4" /></button>
                </div>
                <div className="pl-12"><RiskChip tools={m.tools} /></div>
                {m.status && m.status !== "ok" && (
                  <div className="flex flex-wrap items-center gap-2 pl-12 text-sm">
                    <p className="min-w-0 flex-1 basis-56">{MEMBER_CHIP[m.status].hint}</p>
                    {onReplace && <button type="button" onClick={() => onReplace(m)} aria-pressed={replacingId === m.id} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 font-medium hover:bg-surface-hover"><Replace aria-hidden className="size-4" />Replace {m.title}</button>}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}
