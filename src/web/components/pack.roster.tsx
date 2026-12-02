import { Icons } from "@/lib/icons.ts";
import { getAgent } from "@/lib/market.client.ts";
import { useAsync } from "@/lib/use.async.ts";
import { PACK_MEMBERS_MAX } from "../../contract/contract.pack.ts";
import { moveMember, type DraftMember } from "@/lib/packs.form.ts";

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

/** The roster being built: order matters (it is the order members appear in the division); each row picks a version, moves or is removed. */
export function PackRoster({ members, onChange }: { members: DraftMember[]; onChange: (m: DraftMember[]) => void }) {
  const set = (i: number, patch: Partial<DraftMember>) => onChange(members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <section aria-labelledby="roster-h" className="space-y-2">
      <h3 id="roster-h" className="flex items-baseline gap-2 font-semibold">Roster <span className="text-sm font-normal text-muted-foreground tabular-nums">{members.length}/{PACK_MEMBERS_MAX}</span></h3>
      {members.length === 0
        ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">No bots yet. Search below and add the bots this division needs.</p>
        : (
          <ol className="divide-y rounded-xl border bg-card">
            {members.map((m, i) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2 p-3">
                <span className="w-6 text-center text-sm text-muted-foreground tabular-nums">{i + 1}</span>
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate font-medium">{m.title}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">@{m.id}</p>
                </div>
                <VersionSelect m={m} onVersion={(v) => set(i, { version: v })} />
                <button type="button" className={iconBtn} disabled={i === 0} onClick={() => onChange(moveMember(members, i, -1))} aria-label={`Move ${m.title} up`}><Icons.sortAsc aria-hidden className="size-4" /></button>
                <button type="button" className={iconBtn} disabled={i === members.length - 1} onClick={() => onChange(moveMember(members, i, 1))} aria-label={`Move ${m.title} down`}><Icons.sortDesc aria-hidden className="size-4" /></button>
                <button type="button" className={iconBtn} onClick={() => onChange(members.filter((_, j) => j !== i))} aria-label={`Remove ${m.title}`}><Icons.delete aria-hidden className="size-4" /></button>
              </li>
            ))}
          </ol>
        )}
    </section>
  );
}
