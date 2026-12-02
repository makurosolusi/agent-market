import { useState } from "react";
import { PACK_NAME_MAX, PACK_PURPOSE_MAX, PACK_RULES_MAX } from "../../contract/contract.pack.ts";
import type { Me } from "@/lib/account.client.ts";
import { CATEGORIES } from "@/lib/categories.ts";
import { getPack, publishPack } from "@/lib/packs.client.ts";
import {
  addMember, emptyPackForm, nextPatch, packFindings, PACK_CHANGELOG_MAX, publishBody, slugFromName, tagList, PACK_TAGS_MAX,
  type DraftMember, type PackField, type PackForm,
} from "@/lib/packs.form.ts";
import { Icons } from "@/lib/icons.ts";
import { navigate, packHref } from "@/lib/path.route.ts";
import { useAsync } from "@/lib/use.async.ts";
import { Field, inputCls } from "@/components/builder.fields.tsx";
import { primaryBtn } from "@/components/builder.start.tsx";
import { MemberPicker, toMember } from "@/components/pack.member.picker.tsx";
import { PackRoster } from "@/components/pack.roster.tsx";
import { ErrorState, StatusPage } from "@/components/state.views.tsx";
import { MarketError } from "@/lib/market.client.ts";

/** The build form itself: details, roster and the publish button. `existing` locks the slug (a new version of that pack). */
export function PackBuildForm({ me, initial, existing }: { me: Me; initial: PackForm; existing: boolean }) {
  const [form, setForm] = useState(initial);
  const [slugEdited, setSlugEdited] = useState(existing);
  const [addError, setAddError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const all = packFindings(form, !existing);
  const on = (field: PackField) => (shown ? all.filter((f) => f.field === field).map((f) => ({ field: "slug" as const, blocking: true, message: f.message })) : []);
  const set = (patch: Partial<PackForm>) => { setForm((f) => ({ ...f, ...patch })); setError(null); };
  const text = (k: keyof PackForm) => (e: { target: { value: string } }) => set({ [k]: e.target.value });

  const onAdd = (c: DraftMember) => {
    const r = addMember(form.members, c);
    setAddError(r.error);
    if (!r.error) set({ members: r.members });
  };
  const publish = async () => {
    setShown(true);
    if (all.length) return;
    setBusy(true); setError(null);
    try {
      navigate(packHref(await publishPack(me.handle, publishBody(form))));
    } catch (e) {
      setError(e instanceof MarketError && e.status === 409 ? `${e.message} Pick another slug or version.` : (e as Error).message);
      setBusy(false);
    }
  };
  const tagCount = tagList(form.tags).length;

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void publish(); }} className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{existing ? `New version of ${form.name || form.slug}` : "Build a division"}</h1>
        <p className="mt-1 text-muted-foreground">A division is a team of bots hired together with shared rules. Pick up to 15 bots; each stays pinned to the version you choose.</p>
      </header>

      <fieldset className="space-y-4 rounded-xl border bg-card p-4">
        <legend className="px-1 font-semibold">Division</legend>
        <Field label="Name" count={{ n: form.name.length, max: PACK_NAME_MAX }} findings={on("name")}>
          <input value={form.name} onChange={(e) => set({ name: e.target.value, ...(slugEdited ? {} : { slug: slugFromName(e.target.value) }) })} className={inputCls} />
        </Field>
        <Field label="Slug" hint={existing ? "The slug of an existing pack cannot change." : `Its address: /divisions/${me.handle}/${form.slug || "..."}`} findings={on("slug")}>
          <input value={form.slug} disabled={existing} onChange={(e) => { setSlugEdited(true); set({ slug: e.target.value }); }} className={`${inputCls} font-mono`} />
        </Field>
        <Field label="Purpose" hint="One line shown on the card." count={{ n: form.purpose.length, max: PACK_PURPOSE_MAX }} findings={on("purpose")}>
          <textarea rows={2} value={form.purpose} onChange={text("purpose")} className={`${inputCls} py-2`} />
        </Field>
        <Field label="Rules" hint="Shared rules for the whole division, added to its manager's prompt. Optional." count={{ n: form.rules.length, max: PACK_RULES_MAX }} findings={on("rules")}>
          <textarea rows={6} value={form.rules} onChange={text("rules")} className={`${inputCls} py-2`} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category">
            <select value={form.category} onChange={text("category")} className={inputCls}>
              <option value="">Choose a category</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}
            </select>
          </Field>
          <Field label="Tags" hint="Separate with commas." count={{ n: tagCount, max: PACK_TAGS_MAX, unit: "tags" }} findings={on("tags")}>
            <input value={form.tags} onChange={text("tags")} className={inputCls} />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border bg-card p-4">
        <legend className="px-1 font-semibold">Bots</legend>
        <PackRoster members={form.members} onChange={(members) => { setAddError(null); set({ members }); }} />
        {(addError || on("members").length > 0) && (
          <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger"><Icons.error aria-hidden className="mt-0.5 size-4 shrink-0" />{addError ?? on("members")[0]!.message}</p>
        )}
        <MemberPicker taken={form.members.map((m) => m.id)} onAdd={(c) => onAdd(toMember(c))} />
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border bg-card p-4">
        <legend className="px-1 font-semibold">Release</legend>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label="Version" findings={on("version")}><input value={form.version} onChange={text("version")} className={`${inputCls} font-mono`} /></Field>
          <Field label="What changed" hint="Optional." count={{ n: form.changelog.length, max: PACK_CHANGELOG_MAX }}>
            <input value={form.changelog} onChange={text("changelog")} className={inputCls} />
          </Field>
        </div>
      </fieldset>

      {error && <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-bg px-3 py-2 text-sm text-danger"><Icons.error aria-hidden className="mt-0.5 size-4 shrink-0" />{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={primaryBtn}><Icons.publish aria-hidden className="size-4" />{busy ? "Publishing..." : existing ? "Publish new version" : "Publish division"}</button>
        {shown && all.length > 0 && <p role="status" className="text-sm text-danger">{all.length} {all.length === 1 ? "thing needs" : "things need"} fixing before you can publish.</p>}
      </div>
    </form>
  );
}

/** /build/division: build a division, or with `?pack=author/slug` publish a new version of one of yours. Rendered for signed-in users. */
export function PackBuildPage({ me, packId }: { me: Me; packId: string | null }) {
  const loaded = useAsync(async () => {
    if (!packId) return emptyPackForm();
    const d = await getPack(packId);
    if (d.author.handle !== me.handle) throw new MarketError(403, "forbidden", "Only the author can publish a new version.");
    return {
      ...emptyPackForm(), slug: d.id.split("/")[1] ?? "", name: d.name, purpose: d.purpose, rules: d.rules, category: d.category, tags: d.tags.join(", "), version: nextPatch(d.latestVersion),
      members: d.memberList.map((m) => ({ id: m.id, title: m.title, author: m.author, version: m.version, versions: [m.version] })),
    };
  }, `pack-build:${packId ?? ""}`);
  if (loaded.state === "loading") return <div role="status" aria-label="Loading division" className="h-64 animate-pulse rounded-xl border bg-muted" />;
  if (loaded.state === "error") {
    const e = loaded.error;
    if (e instanceof MarketError && e.status === 403) return <StatusPage code={403} title="You can't edit this division" hint="Only its author can publish a new version." />;
    if (e instanceof MarketError && e.status === 404) return <StatusPage code={404} title="Division not found" hint={`There is no division ${packId}.`} />;
    return <ErrorState message={e.message} />;
  }
  return <PackBuildForm me={me} initial={loaded.data} existing={packId !== null} />;
}
