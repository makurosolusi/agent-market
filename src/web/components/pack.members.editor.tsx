import { useState } from "react";
import { addMember, replaceMember, type DraftMember } from "@/lib/packs.form.ts";
import { Icons } from "@/lib/icons.ts";
import { MemberPicker, toMember } from "@/components/pack.member.picker.tsx";
import { PackRoster } from "@/components/pack.roster.tsx";

/**
 * The one members editor: roster (reorder, version, remove, replace) plus the picker (own and public bots). The build page and the
 * division page's "Manage members" both render it, so the two never drift apart. `error` is a problem raised by the caller (e.g. an empty roster).
 */
export function MembersEditor({ members, onChange, error }: { members: DraftMember[]; onChange: (m: DraftMember[]) => void; error?: string | null }) {
  const [replacing, setReplacing] = useState<DraftMember | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const change = (next: DraftMember[]) => { setAddError(null); if (replacing && !next.some((m) => m.id === replacing.id)) setReplacing(null); onChange(next); };
  const pick = (c: Parameters<typeof toMember>[0]) => {
    const m = toMember(c);
    const r = replacing ? replaceMember(members, replacing.id, m) : addMember(members, m);
    setAddError(r.error);
    if (r.error) return;
    if (replacing) setReplacing(null);
    onChange(r.members);
  };
  const shown = addError ?? error;
  return (
    <div className="space-y-4">
      <PackRoster members={members} onChange={change} onReplace={(m) => setReplacing(replacing?.id === m.id ? null : m)} replacingId={replacing?.id} />
      {shown && <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger"><Icons.error aria-hidden className="mt-0.5 size-4 shrink-0" />{shown}</p>}
      <MemberPicker taken={members.map((m) => m.id)} onAdd={pick} replacing={replacing} onCancelReplace={() => setReplacing(null)} />
    </div>
  );
}
