import { useEffect, useMemo, useState } from "react";
import type { PackDetail } from "../../contract/contract.pack.ts";
import type { Me } from "@/lib/account.client.ts";
import { MarketError } from "@/lib/market.client.ts";
import { publishPack } from "@/lib/packs.client.ts";
import { autoChangelog, changeLines, diffRoster } from "@/lib/packs.diff.ts";
import { formFromPack, packFindings, publishBody, type DraftMember } from "@/lib/packs.form.ts";
import { FixedSeats } from "@/components/pack.members.tsx";
import { rosterForSave } from "@/lib/packs.team.ts";
import { MembersEditor } from "@/components/pack.members.editor.tsx";
import { SaveBar } from "@/components/pack.save.bar.tsx";
import { ConfirmDialog, type ConfirmSpec } from "@/pages/admin/staff.layout.tsx";
import { toast, toastError } from "@/pages/admin/console.ui.tsx";

/**
 * "Manage members" on the division page: edit the roster in place and save. Packs are immutable per version, so Save publishes the next
 * version (patch bump suggested) with an automatic note listing what changed. Warns before leaving with unsaved edits.
 */
export function ManageMembers({ me, pack, onSaved, onDiscard }: { me: Me; pack: PackDetail; onSaved: () => void; onDiscard: () => void }) {
  const base = useMemo(() => formFromPack(pack), [pack]);
  const [members, setMembers] = useState<DraftMember[]>(base.members);
  const [version, setVersion] = useState(base.version);
  const [busy, setBusy] = useState(false);
  const [versionError, setVersionError] = useState<string | null>(null);
  const diff = diffRoster(base.members, members);
  const lines = changeLines(diff);
  const form = { ...base, members, version, changelog: autoChangelog(diff) };
  const findings = packFindings(form, false);
  // Members and version problems show beside their own controls; anything else (a detail the old version already carried) shows in the bar.
  const problem = lines.length > 0 ? findings.find((f) => f.field !== "members" && f.field !== "version")?.message ?? null : null;
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);

  useEffect(() => {
    if (lines.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [lines.length === 0]);

  const save = () => {
    if (findings.length) return;
    setBusy(true); setVersionError(null);
    publishPack(me.handle, { ...publishBody(form), roster: rosterForSave(pack.roster, members) }).then(
      () => { toast(`Changes saved. Published as v${version}.`); onSaved(); },
      (e: Error) => {
        if (e instanceof MarketError && e.status === 409) setVersionError(`${e.message} Open the release details and pick another number.`);
        else toastError(e);
        setBusy(false);
      },
    );
  };

  return (
    <div className="space-y-4 pb-24">
      <p className="text-sm text-muted-foreground">Add, remove, reorder or replace bots. Nothing changes for anyone until you save; people who already hired this division keep what they hired.</p>
      <MembersEditor members={members} onChange={setMembers} error={lines.length > 0 ? findings.find((f) => f.field === "members")?.message : null} />
      <FixedSeats entries={(pack.roster ?? []).filter((e) => e.source !== "packaged")} />
      <SaveBar lines={lines} version={version} onVersion={setVersion} versionError={versionError ?? findings.find((f) => f.field === "version")?.message ?? null}
        problem={problem} busy={busy} onSave={save} onDiscard={() => (lines.length === 0 ? onDiscard() : setConfirm({ title: "Discard your changes?", body: "The division stays as it is now.", confirmLabel: "Discard changes", danger: true, onConfirm: onDiscard }))} />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
