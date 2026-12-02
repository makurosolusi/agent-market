import { useState, type FormEvent } from "react";
import { shortDate } from "@/lib/format.ts";
import { useAsync } from "@/lib/use.async.ts";
import { EmptyState, ErrorState } from "@/components/state.views.tsx";
import { createToken, listTokens, revokeToken, type NewToken } from "./profile.client.ts";

const INPUT = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3";

/** API tokens for the claude-manager CLI: created here, shown once, revocable. */
export function TokensTab() {
  const [n, setN] = useState(0);
  const [name, setName] = useState("");
  const [priv, setPriv] = useState(false);
  const [fresh, setFresh] = useState<NewToken | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<number | null>(null);
  const list = useAsync(listTokens, "tokens", n);
  const fail = (e: Error) => setErr(e.message);
  const create = (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    createToken(name.trim(), priv ? ["publish", "read-private"] : ["publish"]).then((t) => { setFresh(t); setName(""); setN((x) => x + 1); }, fail);
  };
  return (
    <div className="space-y-6">
      <form onSubmit={create} className="max-w-md space-y-3">
        <label className="block text-sm font-medium">Token name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="e.g. laptop CLI" className={INPUT} />
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} className="size-5" /> Also allow reading my private bots</label>
        <button type="submit" className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Create token</button>
        <p className="text-xs text-muted-foreground">Used by the CLI to publish bots. The token can publish as you; keep it secret.</p>
      </form>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      {fresh && (
        <div role="status" className="rounded-xl border border-primary p-4">
          <p className="text-sm font-medium">Copy your new token now. It is shown only once.</p>
          <code className="mt-2 block overflow-x-auto rounded-md bg-muted px-3 py-3 font-mono text-sm whitespace-nowrap select-all">{fresh.token}</code>
          <button type="button" className="mt-2 min-h-11 rounded-md border px-4 text-sm" onClick={() => setFresh(null)}>I have copied it</button>
        </div>
      )}
      {list.state === "loading" && <div role="status" aria-label="Loading tokens" className="h-24 animate-pulse rounded-xl border bg-muted" />}
      {list.state === "error" && <ErrorState message={list.error.message} onRetry={() => setN((x) => x + 1)} />}
      {list.state === "ready" && !list.data.length && <EmptyState title="No API tokens" hint="Create one to publish bots from the command line." />}
      {list.state === "ready" && list.data.length > 0 && (
        <ul className="divide-y rounded-xl border bg-card">
          {list.data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">{t.name}</p>
                <p className="text-sm text-muted-foreground">{t.scopes.join(", ")} · created {shortDate(new Date(t.createdAt).toISOString())} · {t.lastUsedAt ? `last used ${shortDate(new Date(t.lastUsedAt).toISOString())}` : "never used"}</p>
              </div>
              {revoking === t.id ? (
                <span className="flex gap-2">
                  <button type="button" className="min-h-11 rounded-md border border-danger px-4 text-sm font-medium text-danger" onClick={() => { setRevoking(null); revokeToken(t.id).then(() => setN((x) => x + 1), fail); }}>Revoke "{t.name}"</button>
                  <button type="button" className="min-h-11 px-4 text-sm" onClick={() => setRevoking(null)}>Cancel</button>
                </span>
              ) : <button type="button" className="min-h-11 rounded-md border px-4 text-sm font-medium" onClick={() => setRevoking(t.id)}>Revoke</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
