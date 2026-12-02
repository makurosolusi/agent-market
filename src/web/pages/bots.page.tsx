import { BotGallery } from "@/bots/index.ts";

/** `#/bots`: the 30 bot faces an agent's icon can be, in any colour, size and theme; clicking one copies its ref. */
export function BotsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Bots</h1>
      <p className="text-sm text-muted-foreground">30 robot faces for agent icons, the same set claude-manager uses. Pick one in the builder, or click a face here to copy its <code className="font-mono">bot:&lt;id&gt;:&lt;colour&gt;</code> ref.</p>
      <BotGallery />
    </div>
  );
}
