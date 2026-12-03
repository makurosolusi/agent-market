/** The 1200x630 share card as SVG: bot face, name, summary, author and rating on a dark card. Pure; seo.og.ts rasterises it. */
import { FACE_HEX, faceSvg } from "./seo.face.ts";
import { FONT_FAMILY } from "./seo.png.ts";
import { esc, OG_HEIGHT, OG_WIDTH } from "./seo.html.ts";

export interface OgCard {
  siteName: string;
  title: string;
  summary: string;
  /** Handle without the "@". */
  author?: string;
  rating?: { average: number; count: number } | null;
  /** Extra footer fact after the author, e.g. "3 bots · division". */
  note?: string;
  /** Face (BOT_IDS name + palette name) or an uploaded PNG as a `data:` URI. */
  icon: { kind: "bot"; id: string; color: string } | { kind: "png"; dataUri: string };
}

const BG = "#0b1220";
const FG = "#f8fafc";
const MUTED = "#94a3b8";
const TEXT_X = 470;
const TEXT_W = 660;

/** Rough Inter advance in em: the rasteriser has no text measuring, so lines are broken on estimates kept on the safe side. */
const em = (ch: string, bold: boolean): number => (ch === " " ? 0.28 : /[A-Z0-9@%&MW]/.test(ch) ? 0.7 : /[il.,'|!:;]/.test(ch) ? 0.3 : 0.58) + (bold ? 0.04 : 0);
const width = (s: string, px: number, bold: boolean): number => [...s].reduce((w, ch) => w + em(ch, bold) * px, 0);

/** Greedy word wrap into at most `maxLines` lines of `maxW` px; the last line ends with an ellipsis when text is cut. */
export function wrapText(text: string, px: number, bold: boolean, maxW: number, maxLines: number): string[] {
  const words = text.replace(/[\p{Cc}\s]+/gu, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const fits = (s: string) => width(s, px, bold) <= maxW;
  for (let w of words) {
    if (!fits(w)) { while (w && !fits(`${w}…`)) w = w.slice(0, -1); w += "…"; } // one word wider than the card is cut
    const next = cur ? `${cur} ${w}` : w;
    if (fits(next)) { cur = next; continue; }
    lines.push(cur);
    cur = w;
  }
  if (cur) lines.push(cur);
  const out = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let last = out[maxLines - 1] ?? "";
    while (last && !fits(`${last}…`)) last = last.slice(0, -1).trimEnd();
    out[out.length - 1] = `${last}…`;
  }
  return out;
}

const STAR = "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21l1.2-6.9-5-4.9 6.9-1z";
function text(lines: string[], x: number, y: number, px: number, lead: number, fill: string, bold: boolean): string {
  return lines.map((l, i) => `<text x="${x}" y="${y + i * lead}" font-family="${FONT_FAMILY}" font-size="${px}" font-weight="${bold ? 700 : 400}" fill="${fill}">${esc(l)}</text>`).join("");
}

/** Face or uploaded icon, centred on (cx, cy) inside a tinted disc of radius `r`. */
function icon(i: OgCard["icon"], cx: number, cy: number, size: number): string {
  if (i.kind === "png") {
    return `<clipPath id="ic"><rect x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" rx="${size / 5}"/></clipPath>`
      + `<image href="${esc(i.dataUri)}" x="${cx - size / 2}" y="${cy - size / 2}" width="${size}" height="${size}" clip-path="url(#ic)" preserveAspectRatio="xMidYMid slice"/>`;
  }
  const face = faceSvg(i.id, i.color, size).replace("<svg ", `<svg x="${cx - size / 2}" y="${cy - size / 2}" `);
  return `<circle cx="${cx}" cy="${cy}" r="${size * 0.58}" fill="${FACE_HEX[i.color] ?? FACE_HEX.slate}" fill-opacity="0.16"/>${face}`;
}

export function cardSvg(c: OgCard): string {
  const title = wrapText(c.title, 60, true, TEXT_W, 2);
  const summary = wrapText(c.summary, 29, false, TEXT_W, title.length > 1 ? 3 : 4);
  const titleY = 205;
  const summaryY = titleY + title.length * 68 + 14;
  const foot: string[] = [];
  let x = TEXT_X;
  if (c.author) {
    const by = `by @${c.author}`;
    foot.push(text([by], x, 548, 28, 0, FG, true));
    x += width(by, 28, true) + 36;
  }
  if (c.note) foot.push(text([c.note], x, 548, 28, 0, MUTED, false));
  if (c.rating && c.rating.count > 0) {
    const r = `${c.rating.average.toFixed(1)} (${c.rating.count})`;
    foot.push(`<path d="${STAR}" transform="translate(${x} 523) scale(1.25)" fill="#facc15"/>`, text([r], x + 36, 548, 28, 0, MUTED, false));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">`
    + `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${BG}"/>`
    + faceSvg("manager", "violet", 44).replace("<svg ", '<svg x="80" y="52" ')
    + text([c.siteName.slice(0, 40)], 138, 86, 26, 0, MUTED, true)
    + icon(c.icon, 250, 330, 300)
    + text(title, TEXT_X, titleY, 60, 68, FG, true)
    + text(summary, TEXT_X, summaryY, 29, 42, MUTED, false)
    + foot.join("")
    + "</svg>";
}
