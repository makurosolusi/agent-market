import { useState } from "react";
import type { AgentIcon as Icon } from "../../contract/contract.types.ts";
import { BotPicker } from "@/bots/index.ts";
import { uploadIcon } from "@/lib/builder.client.ts";

/** Bot face + colour chooser plus PNG upload (64-256 px square, 100 KB max). `onChange` gets the new icon. */
export function IconPicker({ value, onChange }: { value: Icon; onChange: (i: Icon) => void }) {
  const [err, setErr] = useState("");
  return (
    <div className="space-y-3">
      <BotPicker
        name="icon"
        value={value.kind === "bot" ? { id: value.name, color: value.color } : null}
        onChange={(v) => onChange({ kind: "bot", name: v.id, color: v.color })}
        legend={<>Icon <a href="/faces" className="ml-2 inline-flex min-h-11 items-center text-sm font-normal underline">See all faces</a></>}
      />
      <label className="block text-sm">
        Or upload a PNG (square, 64-256 px, up to 100 KB)
        <input type="file" accept="image/png" className="mt-1 block min-h-11 w-full text-sm"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try { setErr(""); onChange({ kind: "png", sha256: await uploadIcon(f) }); } catch (x) { setErr((x as Error).message); }
          }} />
      </label>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  );
}
