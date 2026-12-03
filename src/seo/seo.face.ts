/** A bot face as a standalone SVG string (server-only: the rasteriser and the static icon script read it, browsers get the React component). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BotFace } from "../web/bots/bot.face.tsx";

/** Dark-theme head colours of the bot kit (bots.css `--bot-*` under [data-theme="dark"]); they read well on the dark share card. */
export const FACE_HEX: Record<string, string> = {
  slate: "#94a3b8", red: "#f87171", orange: "#fb923c", amber: "#facc15", lime: "#a3e635", green: "#4ade80",
  teal: "#2dd4bf", cyan: "#22d3ee", blue: "#60a5fa", indigo: "#818cf8", violet: "#a78bfa", pink: "#f472b6",
};
const FALLBACK_HEX = FACE_HEX.slate!;

/** `id` is a BOT_IDS name (anything else draws the default bot), `color` a palette name or a CSS hex colour. */
export function faceSvg(id: string, color: string, size: number): string {
  const head = FACE_HEX[color] ?? (/^#[0-9a-f]{6}$/i.test(color) ? color : FALLBACK_HEX);
  // Drawn at 64 (below the kit's "tinted disc" size, which uses color-mix that resvg cannot read) and scaled by its width/height.
  const svg = renderToStaticMarkup(createElement(BotFace, { id, color: head, size: 64, decorative: true })).replace('width="64" height="64"', `width="${size}" height="${size}"`);
  // resvg has no CSS variables: bake in each `var(--x, fallback)` fallback (the kit's ink, screen and eye colours).
  return svg.replace(/var\(--[\w-]+,\s*([^)]+)\)/g, "$1").replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
}
