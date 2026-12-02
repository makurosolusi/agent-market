import { useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { BOT_IDS, BotFace } from "@/bots/index.ts";
import { useAsync } from "@/lib/use.async.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { getAdminCategories, getFeatured, saveCategory, setFeatured, type AdminCategory } from "./staff.client.ts";
import { BTN, BTN_PRIMARY, INPUT, Notice, Skeleton } from "./staff.layout.tsx";

const ICON_BTN = "inline-flex size-11 items-center justify-center rounded-md border disabled:opacity-40";
type Msg = { ok: boolean; text: string } | null;

/** Featured shelf on /market: add listed agents by "author/slug", reorder, remove, then save the whole order. */
export function FeaturedPanel() {
  const loaded = useAsync(() => getFeatured(), "featured");
  if (loaded.state === "loading") return <Skeleton />;
  if (loaded.state === "error") return <ErrorState message={loaded.error.message} />;
  return <FeaturedEditor initial={loaded.data.items.map((a) => ({ id: a.id, title: a.title }))} />;
}

export function FeaturedEditor({ initial }: { initial: { id: string; title: string }[] }) {
  const [list, setList] = useState(initial);
  const [add, setAdd] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const move = (i: number, by: number) => setList((l) => { const c = [...l]; [c[i], c[i + by]] = [c[i + by]!, c[i]!]; return c; });
  const save = () => {
    setMsg(null);
    setFeatured(list.map((a) => a.id)).then(
      (r) => { setList(r.items.map((a) => ({ id: a.id, title: a.title }))); setMsg({ ok: true, text: "Featured list saved." }); },
      (e: Error) => setMsg({ ok: false, text: e.message }),
    );
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Shown first on the market, in this order. Only listed agents can be featured.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const id = add.trim().toLowerCase();
        if (id && !list.some((a) => a.id === id)) setList((l) => [...l, { id, title: "" }]);
        setAdd("");
      }}>
        <label className="min-w-0 flex-1 text-sm font-medium">Agent id (author/slug)
          <input value={add} onChange={(e) => setAdd(e.target.value)} pattern="[^/\s]+/[^/\s]+" placeholder="acme/code-reviewer" className={INPUT} />
        </label>
        <button className={BTN}>Add</button>
      </form>
      {list.length === 0 ? <EmptyState title="Nothing featured yet" hint="Add an agent id above, then save." /> : (
        <ol className="divide-y rounded-xl border bg-card">
          {list.map((a, i) => (
            <li key={a.id} className="flex items-center gap-2 p-2 text-sm">
              <span className="w-6 text-center text-muted-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1 break-words"><span className="font-mono">{a.id}</span>{a.title && <span className="text-muted-foreground"> · {a.title}</span>}</span>
              <button type="button" className={ICON_BTN} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${a.id} up`}><ArrowUp aria-hidden className="size-4" /></button>
              <button type="button" className={ICON_BTN} disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${a.id} down`}><ArrowDown aria-hidden className="size-4" /></button>
              <button type="button" className={ICON_BTN} onClick={() => setList((l) => l.filter((x) => x.id !== a.id))} aria-label={`Remove ${a.id}`}><X aria-hidden className="size-4" /></button>
            </li>
          ))}
        </ol>
      )}
      <Notice msg={msg} />
      <button type="button" className={BTN_PRIMARY} onClick={save}>Save order</button>
    </div>
  );
}

/** One category row: label, bot face, order, hidden; saved on its own. */
function CategoryRow({ c, onSaved }: { c: AdminCategory; onSaved: (m: Msg) => void }) {
  const [v, setV] = useState(c);
  const id = `cat-${c.slug}`;
  return (
    <tr className="border-t align-top">
      <th scope="row" className="p-2 text-left font-mono text-sm font-normal">{c.slug}</th>
      <td className="p-2"><input aria-label={`Label for ${c.slug}`} value={v.label} maxLength={40} onChange={(e) => setV({ ...v, label: e.target.value })} className={`${INPUT} mt-0`} /></td>
      <td className="p-2">
        <div className="flex items-center gap-2">
          <BotFace id={v.botIcon} size={32} decorative />
          <select aria-label={`Bot face for ${c.slug}`} value={v.botIcon} onChange={(e) => setV({ ...v, botIcon: e.target.value })} className={`${INPUT} mt-0`}>
            {!BOT_IDS.includes(v.botIcon as never) && <option value={v.botIcon}>{v.botIcon}</option>}
            {BOT_IDS.map((b) => <option key={b}>{b}</option>)}
          </select>
        </div>
      </td>
      <td className="p-2"><input aria-label={`Order of ${c.slug}`} type="number" step={1} value={v.sort} onChange={(e) => setV({ ...v, sort: Number(e.target.value) })} className={`${INPUT} mt-0 w-20`} /></td>
      <td className="p-2"><label htmlFor={id} className="inline-flex min-h-11 items-center gap-2 text-sm"><input id={id} type="checkbox" checked={v.hidden} onChange={(e) => setV({ ...v, hidden: e.target.checked })} className="size-5" />Hidden</label></td>
      <td className="p-2"><button type="button" className={BTN} onClick={() => saveCategory({ ...v, botIcon: BOT_IDS.includes(v.botIcon as never) ? v.botIcon : undefined })
        .then(() => onSaved({ ok: true, text: `Saved ${c.slug}.` }), (e: Error) => onSaved({ ok: false, text: e.message }))}>Save<span className="sr-only"> {c.slug}</span></button></td>
    </tr>
  );
}

/** Category chips on /market: edit label, bot face, order and visibility; add new ones by slug. */
export function CategoriesPanel() {
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<Msg>(null);
  const cats = useAsync(() => getAdminCategories(), "categories", n);
  const saved = (m: Msg) => { setMsg(m); if (m?.ok) setN((x) => x + 1); };
  if (cats.state === "loading") return <Skeleton />;
  if (cats.state === "error") return <ErrorState message={cats.error.message} onRetry={() => setN((x) => x + 1)} />;
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[40rem] text-sm">
          <caption className="sr-only">Categories</caption>
          <thead><tr className="text-left text-muted-foreground"><th scope="col" className="p-2">Slug</th><th scope="col" className="p-2">Label</th><th scope="col" className="p-2">Bot</th><th scope="col" className="p-2">Order</th><th scope="col" className="p-2">Visibility</th><th scope="col" className="p-2"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{cats.data.items.map((c) => <CategoryRow key={`${c.slug}:${n}`} c={c} onSaved={saved} />)}</tbody>
        </table>
      </div>
      <Notice msg={msg} />
      <form className="flex flex-wrap items-end gap-2 rounded-xl border p-4" aria-label="Add a category" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const form = e.currentTarget;
        saveCategory({ slug: String(f.get("slug")).trim(), label: String(f.get("label")).trim(), botIcon: String(f.get("botIcon")), hidden: false, sort: cats.data.items.length * 10 + 10 })
          .then(() => { form.reset(); saved({ ok: true, text: "Category added." }); }, (x: Error) => setMsg({ ok: false, text: x.message }));
      }}>
        <label className="text-sm font-medium">Slug<input name="slug" required pattern="[a-z0-9][a-z0-9\-]*" maxLength={40} className={INPUT} /></label>
        <label className="text-sm font-medium">Label<input name="label" required maxLength={40} className={INPUT} /></label>
        <label className="text-sm font-medium">Bot<select name="botIcon" className={INPUT}>{BOT_IDS.map((b) => <option key={b}>{b}</option>)}</select></label>
        <button className={BTN_PRIMARY}>Add category</button>
      </form>
    </div>
  );
}
