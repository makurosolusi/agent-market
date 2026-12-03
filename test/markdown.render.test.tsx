import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, safeHref } from "../src/web/lib/markdown.render.tsx";
import { AssistantRow, DraftRow, NoticeRow } from "../src/web/components/assistant.rows.tsx";

const md = (t: string) => renderToStaticMarkup(<Markdown text={t} />);

describe("markdown renderer", () => {
  test("bold, italic and inline code render as elements, not as markers", () => {
    const h = md("**Internet Data Researcher** (slug: `internet-data-researcher`) and *soft*");
    expect(h).toContain("<strong>Internet Data Researcher</strong>");
    expect(h).toContain("internet-data-researcher</code>");
    expect(h).toContain("<em>soft</em>");
    expect(h).not.toContain("**");
    expect(h).not.toContain("`");
  });

  test("bullet and numbered lists, with a nested list inside an item", () => {
    const h = md("- **Fungsi:** cari data\n- second\n  - nested one\n  - nested two\n- third\n\n1. one\n2. two");
    expect(h).toContain("<ul");
    expect(h).toContain("<strong>Fungsi:</strong>");
    expect(h).toMatch(/<li>second<ul[^>]*><li>nested one<\/li><li>nested two<\/li><\/ul><\/li>/);
    expect(h).toMatch(/<ol[^>]*><li>one<\/li><li>two<\/li><\/ol>/);
  });

  test("fenced code keeps its text verbatim and offers Copy; markdown inside is not parsed", () => {
    const h = md("```ts\nconst a = **b**;\n```");
    expect(h).toContain("Copy");
    expect(h).toContain("const a = **b**;");
    expect(h).not.toContain("<strong>");
  });

  test("headings are scaled down, quotes and tables render", () => {
    const h = md("# Title\n\n> quoted\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(h).toContain('role="heading"');
    expect(h).not.toContain("<h1");
    expect(h).toContain("<blockquote");
    expect(h).toMatch(/<th[^>]*>a<\/th>/);
    expect(h).toMatch(/<td[^>]*>2<\/td>/);
  });

  test("links open safely in a new tab and only http, https and mailto are linked", () => {
    const h = md("[ok](https://example.com/x) [bad](javascript:alert(1)) [mail](mailto:a@b.co) [rel](/local)");
    expect(h).toContain('href="https://example.com/x"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('rel="noopener noreferrer nofollow"');
    expect(h).toContain('href="mailto:a@b.co"');
    expect(h).not.toContain("javascript:");
    expect(h).not.toContain('href="/local"');
    expect(h).toContain("bad");
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref(" JAVASCRIPT:alert(1)")).toBeNull();
  });

  test("raw HTML from the model is escaped", () => {
    const h = md('<img src=x onerror=alert(1)> <script>alert(1)</script> **b**');
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<script");
    expect(h).toContain("&lt;script&gt;");
  });

  test("unfinished markdown mid-stream formats to the end instead of showing markers", () => {
    expect(md("Here is **bold so f")).toContain("<strong>bold so f</strong>");
    expect(md("Run `npm inst")).toContain("<code");
    expect(md("Run `npm inst")).not.toContain("`");
    const open = md("Code:\n\n```js\nlet x = 1");
    expect(open).toContain("let x = 1");
    expect(open).toContain("Copy");
    expect(md("2 ** 3 and a * b")).not.toContain("<strong>");
  });
});

describe("markdown in the assistant rows", () => {
  test("an assistant reply is formatted", () => {
    const h = renderToStaticMarkup(<AssistantRow item={{ id: 1, kind: "assistant", text: "- **Fungsi:** x\n- `slug`" }} />);
    expect(h).toContain("<strong>Fungsi:</strong>");
    expect(h).toContain("<li>");
    expect(h).not.toContain("**");
  });

  test("draft summary and decline notice are formatted too", () => {
    expect(renderToStaticMarkup(<DraftRow item={{ id: 2, kind: "draft", summary: "Set **title**", changed: [] } as never} canUndo={false} onUndo={() => {}} />)).toContain("<strong>title</strong>");
    expect(renderToStaticMarkup(<NoticeRow item={{ id: 3, kind: "notice", text: "I can only help with `bots`" }} />)).toContain("bots</code>");
  });
});
