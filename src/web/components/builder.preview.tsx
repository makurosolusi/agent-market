import { useState } from "react";
import type { AgentDetail } from "../../contract/contract.types.ts";
import { descriptionOf, tagList, type BotForm } from "@/lib/builder.form.ts";
import { AgentCard } from "@/components/agent.card.tsx";
import { AgentDetailView } from "@/components/agent.detail.view.tsx";
import { cn } from "@/lib/cn.ts";

const PAGE_ZOOM = 0.55;

/** The listing the market will serve for this form, as /market renders it (new bot: no downloads, no ratings, v1.0.0). */
export function previewAgent(f: BotForm, handle: string, now = new Date().toISOString()): AgentDetail {
  const tools = f.tools.map((t) => t.name);
  return {
    id: `${handle}/${f.slug || "your-bot"}`, author: { handle, verified: false }, title: f.title || "Untitled bot",
    summary: descriptionOf(f).slice(0, 280) || "Describe what the bot does in the Job step.", category: f.category, type: "worker",
    tags: tagList(f.tags), icon: f.icon, license: f.license, latestVersion: "1.0.0", tools, downloads: 0, rating: { average: null, count: 0 },
    createdAt: now, updatedAt: now, requires: { tools, mcpServers: [], models: [] },
    versions: [{ version: "1.0.0", sha256: "", size: 0, tools, changelog: "Initial version", createdAt: now, yanked: null }], versionsCursor: null,
  };
}

/** Live preview: the market card or the detail page, inert (nothing in it can be clicked). */
export function BuilderPreview({ form, handle }: { form: BotForm; handle: string }) {
  const [tab, setTab] = useState<"card" | "page">("card");
  const a = previewAgent(form, handle);
  const tabCls = (on: boolean) => cn("min-h-11 flex-1 rounded-md px-3 text-sm font-medium", on ? "bg-card shadow-sm" : "text-muted-foreground");
  return (
    <section aria-labelledby="preview-h" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="preview-h" className="text-sm font-semibold">Preview</h2>
        <span className="text-xs text-muted-foreground">As it will appear in the market</span>
      </div>
      <div role="group" aria-label="Preview view" className="flex gap-1 rounded-lg bg-muted p-1">
        <button type="button" aria-pressed={tab === "card"} onClick={() => setTab("card")} className={tabCls(tab === "card")}>Card</button>
        <button type="button" aria-pressed={tab === "page"} onClick={() => setTab("page")} className={tabCls(tab === "page")}>Detail page</button>
      </div>
      <div inert className="select-none">
        {tab === "card"
          ? <ul className="list-none"><AgentCard agent={a} /></ul>
          // ponytail: CSS zoom shrinks the real detail page into the side pane; a dedicated compact view only if this reads badly.
          : <div className="overflow-hidden rounded-xl border bg-background p-4"><div style={{ zoom: PAGE_ZOOM }}>
              <AgentDetailView agent={a} extras={{ reviews: [], comments: [], hirers: [] }} marketUrl={typeof location === "undefined" ? "" : location.origin} />
            </div></div>}
      </div>
    </section>
  );
}
