import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn.ts";

// A small chat-sized markdown renderer. It builds React elements only (no raw HTML), so everything the model writes is escaped by React.

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const INLINE = /`([^`\n]+)`|\*\*(\S(?:[^\n]*?\S)?)\*\*|(?<![\w*])\*(\S(?:[^*\n]*?\S)?)\*(?![\w*])|(?<!\w)_(\S(?:[^_\n]*?\S)?)_(?!\w)|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** The link target when it is http, https or mailto; anything else (javascript:, data:, relative) is refused. */
export function safeHref(raw: string): string | null {
  try { const u = new URL(raw); return SAFE_PROTOCOLS.has(u.protocol) ? u.href : null; } catch { return null; }
}

const codeCls = "rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]";

/** Inline markdown to nodes; an unfinished `**` or backtick at the end (mid-stream) formats to the end instead of showing the marker. */
export function renderInline(s: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, n = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = `${key}${n++}`;
    if (m[1] !== undefined) out.push(<code key={k} className={codeCls}>{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{renderInline(m[2], k)}</strong>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<em key={k}>{renderInline((m[3] ?? m[4])!, k)}</em>);
    else {
      const href = safeHref(m[6]!);
      out.push(href ? <a key={k} href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-brand underline underline-offset-2">{renderInline(m[5]!, k)}</a> : m[5]);
    }
    last = m.index + m[0].length;
  }
  const tail = s.slice(last);
  const open = /\*\*(?=\S)|`(?=[^`\s])/.exec(tail);
  if (!open) { if (tail) out.push(tail); return out; }
  if (open.index) out.push(tail.slice(0, open.index));
  const rest = tail.slice(open.index + open[0].length);
  const k = `${key}t`;
  out.push(open[0] === "`" ? <code key={k} className={codeCls}>{rest}</code> : <strong key={k}>{renderInline(rest, k)}</strong>);
  return out;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  };
  return (
    <div className="overflow-hidden rounded-lg border bg-muted">
      <div className="flex items-center justify-between border-b px-3 py-1 text-xs text-muted-foreground">
        <span>{lang || "code"}</span>
        <button type="button" onClick={copy} className="min-h-6 rounded px-2 hover:bg-surface-hover">{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed"><code>{code}</code></pre>
    </div>
  );
}

type Item = { indent: number; ordered: boolean; text: string };
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*```\s*([\w+-]*)/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const HEAD_CLS = ["text-base font-semibold", "text-base font-semibold", "text-sm font-semibold", "text-sm font-semibold", "text-sm font-medium", "text-sm font-medium"];

function list(items: Item[], from: number, key: string): [ReactNode, number] {
  const base = items[from]!.indent;
  const lis: ReactNode[] = [];
  let kids: ReactNode[] = [], text = "", i = from, open = false;
  const flush = () => { if (open) lis.push(<li key={`${key}.${lis.length}`}>{renderInline(text, `${key}.${lis.length}`)}{kids}</li>); kids = []; open = false; };
  while (i < items.length && items[i]!.indent >= base) {
    if (items[i]!.indent > base && open) { const [el, next] = list(items, i, `${key}.${lis.length}n`); kids.push(el); i = next; continue; }
    flush(); text = items[i]!.text; open = true; i++;
  }
  flush();
  const Tag = items[from]!.ordered ? "ol" : "ul";
  return [<Tag key={key} className={cn("space-y-1 pl-5", Tag === "ol" ? "list-decimal" : "list-disc")}>{lis}</Tag>, i];
}

const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** Markdown blocks to elements: paragraphs, headings, lists (nested), code fences, quotes and tables. */
export function renderBlocks(src: string, key = "b"): ReactNode[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  const starts = (l: string) => FENCE.test(l) || HEADING.test(l) || ITEM.test(l) || /^\s*>/.test(l);
  for (let i = 0; i < lines.length;) {
    const l = lines[i]!, k = `${key}${out.length}`;
    let m: RegExpExecArray | null;
    if (!l.trim()) { i++; continue; }
    if ((m = FENCE.exec(l))) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]!); i++) body.push(lines[i]!);
      i++; // a fence still open at the end (mid-stream) renders as code so far
      out.push(<CodeBlock key={k} code={body.join("\n")} lang={m[1]!} />);
    } else if ((m = HEADING.exec(l))) {
      out.push(<p key={k} role="heading" aria-level={m[1]!.length} className={HEAD_CLS[m[1]!.length - 1]}>{renderInline(m[2]!, k)}</p>);
      i++;
    } else if (/^\s*>/.test(l)) {
      const q: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) q.push(lines[i]!.replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={k} className="space-y-2 border-l-2 pl-3 text-muted-foreground">{renderBlocks(q.join("\n"), k)}</blockquote>);
    } else if (ITEM.test(l)) {
      const items: Item[] = [];
      for (; i < lines.length && (ITEM.test(lines[i]!) || (lines[i]!.trim() && /^\s+/.test(lines[i]!) && items.length)); i++) {
        const im = ITEM.exec(lines[i]!);
        if (im) items.push({ indent: im[1]!.length, ordered: /\d/.test(im[2]!), text: im[3]! });
        else items[items.length - 1]!.text += ` ${lines[i]!.trim()}`;
      }
      out.push(list(items, 0, k)[0]);
    } else if (l.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
      const head = cells(l), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) rows.push(cells(lines[i]!));
      out.push(
        <div key={k} className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs">
          <thead><tr>{head.map((c, j) => <th key={j} className="border-b px-2 py-1 font-semibold">{renderInline(c, `${k}h${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j} className="border-b px-2 py-1">{renderInline(c, `${k}${a}.${j}`)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
    } else {
      const p: string[] = [];
      for (; i < lines.length && lines[i]!.trim() && (!p.length || !starts(lines[i]!)); i++) p.push(lines[i]!);
      out.push(<p key={k} className="whitespace-pre-line">{renderInline(p.join("\n"), k)}</p>);
    }
  }
  return out;
}

/** Chat-sized markdown for model-written text. */
export const Markdown = ({ text, className }: { text: string; className?: string }) => <div className={cn("min-w-0 space-y-2 break-words", className)}>{renderBlocks(text)}</div>;
