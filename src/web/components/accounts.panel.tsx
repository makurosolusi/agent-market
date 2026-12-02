import { useState } from "react";
import { createAccount } from "@/lib/setup.client.ts";

const input = "mt-1 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-normal";

/** Admin form: create a local author account (handle + password) so people can publish while GitHub sign-in is off. */
export function AccountsPanel() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="max-w-2xl space-y-3 rounded-xl border p-4" aria-label="Accounts" onSubmit={(e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const f = new FormData(form);
      setMsg(null);
      createAccount(String(f.get("handle")), String(f.get("password"))).then(
        (u) => { form.reset(); setMsg({ ok: true, text: `Created ${u.handle}. Share the password with them; they sign in at #/login.` }); },
        (x: Error) => setMsg({ ok: false, text: x.message }),
      );
    }}>
      <h2 className="font-semibold">Accounts</h2>
      <p className="text-sm text-muted-foreground">Create an author account so someone can sign in and publish agents.</p>
      <label className="block text-sm font-medium">Handle<input name="handle" required autoComplete="off" className={input} /></label>
      <label className="block text-sm font-medium">Password (at least 10 characters)<input name="password" type="password" required minLength={10} autoComplete="new-password" className={input} /></label>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm" : "text-sm text-danger"}>{msg.text}</p>}
      <button className="min-h-11 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Create account</button>
    </form>
  );
}
