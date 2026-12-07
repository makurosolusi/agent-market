import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseAgentDetail } from "../src/contract/contract.validate.ts";
import type { BundleFile } from "../src/contract/contract.types.ts";
import { AgentCard } from "../src/web/components/agent.card.tsx";
import { AgentDetailView } from "../src/web/components/agent.detail.view.tsx";
import { BundleFiles } from "../src/web/components/bundle.files.tsx";
import { CodeLines, DiffLines } from "../src/web/components/code.viewer.tsx";
import { bundleFileUrl, changeOf, lineDiff } from "../src/web/lib/bundle.text.ts";

const detail = parseAgentDetail(JSON.parse(JSON.stringify(require("../fixtures/api/v1/agents/acme/code-reviewer.json"))));
const extras = { reviews: [], comments: [], hirers: [] };
const MARKET = "https://market.example";
const FILES: BundleFile[] = [
  { path: "SKILL.md", size: 120, sha256: "a".repeat(64), mode: "0644" },
  { path: "scripts/run.sh", size: 2048, sha256: "b".repeat(64), mode: "0755" },
];
const WARNING = "Contains code that runs on your machine";

describe("bundle UI", () => {
  test("the detail page warns and lists files only when the latest version has files", () => {
    const none = renderToStaticMarkup(<AgentDetailView agent={detail} extras={extras} marketUrl={MARKET} />);
    expect(none).not.toContain(WARNING);
    expect(none).not.toContain(">Files<");
    const withFiles = renderToStaticMarkup(<AgentDetailView agent={{ ...detail, files: FILES, hasCode: true }} extras={extras} marketUrl={MARKET} />);
    expect(withFiles).toContain(WARNING);
    expect(withFiles).toContain(">Files<");
    expect(withFiles).not.toContain("border-l");
  });

  test("every bundle version states the minimum claude-manager, a single-file one does not", () => {
    const NEEDS = "Needs claude-manager 3.15.0 or newer";
    expect(renderToStaticMarkup(<AgentDetailView agent={detail} extras={extras} marketUrl={MARKET} />)).not.toContain(NEEDS);
    expect(renderToStaticMarkup(<AgentDetailView agent={{ ...detail, files: [FILES[0]!] }} extras={extras} marketUrl={MARKET} />)).toContain(NEEDS);
    expect(renderToStaticMarkup(<AgentDetailView agent={{ ...detail, files: FILES, hasCode: true }} extras={extras} marketUrl={MARKET} />)).toContain(NEEDS);
  });

  test("a docs-only bundle lists its files without the code warning", () => {
    const docs = renderToStaticMarkup(<AgentDetailView agent={{ ...detail, files: [FILES[0]!] }} extras={extras} marketUrl={MARKET} />);
    expect(docs).toContain(">Files<");
    expect(docs).not.toContain(WARNING);
  });

  test("the tree shows paths, sizes, short sha and the executable mark", () => {
    const html = renderToStaticMarkup(<BundleFiles agentId="acme/x" version="1.0.0" files={FILES} />);
    expect(html).toContain("SKILL.md");
    expect(html).toContain("scripts/");
    expect(html).toContain("run.sh");
    expect(html).toContain("2.0 KB");
    expect(html).toContain("120 B");
    expect(html).toContain("bbbbbbbb");
    expect(html.match(/>executable</g)!.length).toBe(1); // only run.sh
  });

  test("the card shows a Code badge only when hasCode", () => {
    const a = { ...detail };
    expect(renderToStaticMarkup(<AgentCard agent={a} />)).not.toContain(">Code<");
    expect(renderToStaticMarkup(<AgentCard agent={{ ...a, hasCode: true }} />)).toContain(">Code<");
  });

  test("the viewer escapes file content and numbers lines", () => {
    const html = renderToStaticMarkup(<CodeLines text={"<script>alert(1)</script>\nsecond"} label="Contents of x" />);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('tabindex="0"');
    expect(html).toContain(">2<");
  });

  test("lineDiff marks added and removed lines", () => {
    const d = lineDiff("a\nb\nc", "a\nc\nd");
    expect(d).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "same", text: "c" }, { kind: "add", text: "d" }]);
    const html = renderToStaticMarkup(<DiffLines lines={d} label="Changes" />);
    expect(html).toContain("removed: ");
    expect(html).toContain("added: ");
  });

  test("changeOf and bundleFileUrl", () => {
    const prev = [{ ...FILES[0]! }, { ...FILES[1]!, sha256: "c".repeat(64) }];
    expect(changeOf(FILES[0]!, prev)).toBe("same");
    expect(changeOf(FILES[1]!, prev)).toBe("changed");
    expect(changeOf({ ...FILES[0]!, path: "new.md" }, prev)).toBe("new");
    expect(bundleFileUrl("a/b", "1.0.0", "scripts/my run.sh")).toBe("/v1/agents/a/b/versions/1.0.0/files/scripts/my%20run.sh");
  });
});
