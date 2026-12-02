import { Bug, FileText, FlaskConical, Code, SearchCheck, Shield, Terminal, Wrench, type LucideIcon } from "lucide-react";
import type { AgentIcon as Icon } from "../../contract/contract.types.ts";
import { iconColorVar } from "@/lib/icon.tokens.ts";
import { BotFace } from "@/bots/index.ts";

/** Lucide ids the web bundles for listings made before bot faces (the whole set would add hundreds of KB); any other curated id falls back to the default bot. */
const LUCIDE: Record<string, LucideIcon> = {
  "search-check": SearchCheck, "flask-conical": FlaskConical, "file-text": FileText, bug: Bug, shield: Shield, code: Code, terminal: Terminal, wrench: Wrench,
};

/** Agent icon: uploaded PNG, a bot face, a legacy lucide glyph on a tinted tile, or the default bot. `title` names it for assistive tech. */
export function AgentIcon({ icon, size = 48, title }: { icon: Icon; size?: number; title: string }) {
  if (icon.kind === "png") {
    return <img src={`/assets/icons/${icon.sha256}.png`} width={size} height={size} alt={`${title} icon`} className="shrink-0 rounded-lg object-cover" />;
  }
  if (icon.kind === "bot") return <BotFace id={icon.name} color={icon.color} size={size} title={`${title} icon`} className="shrink-0" />;
  const color = iconColorVar(icon.color);
  const Glyph = LUCIDE[icon.name];
  if (!Glyph) return <BotFace id="default" color={icon.color} size={size} title={`${title} icon`} className="shrink-0" />;
  return (
    <span
      role="img"
      aria-label={`${title} icon`}
      style={{ width: size, height: size, color, background: `color-mix(in srgb, ${color} 16%, var(--background))` }}
      className="inline-flex shrink-0 items-center justify-center rounded-lg"
    >
      <Glyph aria-hidden width={size * 0.55} height={size * 0.55} />
    </span>
  );
}
