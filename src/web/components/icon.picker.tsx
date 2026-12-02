import { useState } from "react";
import { ICON_COLORS, type AgentIcon as Icon, type IconColor } from "../../contract/contract.types.ts";
import { CURATED_ICONS } from "../../icons/icon.curated.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { iconColorVar } from "@/lib/icon.tokens.ts";
import { uploadIcon } from "@/lib/builder.client.ts";

/** Curated glyph + colour chooser plus PNG upload (64-256 px square, 100 KB max). `onChange` gets the new icon. */
export function IconPicker({ value, onChange }: { value: Icon; onChange: (i: Icon) => void }) {
  const [err, setErr] = useState("");
  const cur = value.kind === "curated" ? value : { name: "wrench", color: "slate" as IconColor };
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Icon</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Glyph">
        {CURATED_ICONS.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value.kind === "curated" && cur.name === n} aria-label={n}
            onClick={() => onChange({ kind: "curated", name: n, color: cur.color })}
            className="min-h-11 min-w-11 rounded-md border p-1 aria-checked:ring-2 aria-checked:ring-ring">
            <AgentIcon icon={{ kind: "curated", name: n, color: cur.color }} size={36} title={n} />
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
        {ICON_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={value.kind === "curated" && cur.color === c} aria-label={c}
            onClick={() => onChange({ kind: "curated", name: cur.name, color: c })}
            style={{ background: iconColorVar(c) }} className="size-11 rounded-full border aria-checked:ring-2 aria-checked:ring-ring aria-checked:ring-offset-2" />
        ))}
      </div>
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
    </fieldset>
  );
}
