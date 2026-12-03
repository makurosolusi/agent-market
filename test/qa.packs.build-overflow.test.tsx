import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PackBuildForm } from "../src/web/pages/pack.build.page.tsx";
import { emptyPackForm, type DraftMember } from "../src/web/lib/packs.form.ts";
import type { Me } from "../src/web/lib/account.client.ts";

// test-only fixtures
const me = { id: 1, handle: "acme", displayName: "Acme", role: "user" } as Me;
const bot: DraftMember = { id: "acme/bot-1", title: "Bot 1", author: "acme", version: "1.0.0", versions: ["1.0.0"] };

describe("QA: /build/division at phone width", () => {
  // Browser repro (Chrome 375px, signed in, one bot added): document.scrollWidth is 384 > clientWidth 375.
  // A <fieldset> defaults to min-inline-size: min-content, so the roster row (version select + move/remove buttons)
  // pushes the Bots card past the viewport. The fieldset that holds the roster must opt out with min-w-0 (as builder.page does).
  test("the roster fieldset can shrink below its content (min-w-0)", () => {
    const html = renderToStaticMarkup(<PackBuildForm me={me} initial={{ ...emptyPackForm(), slug: "team", members: [bot] }} existing={false} />);
    const holder = html.split("<fieldset").find((part) => part.includes("Roster"));
    expect(holder).toBeDefined();
    expect(holder!.slice(0, holder!.indexOf(">"))).toMatch(/\bmin-w-0\b/);
  });
});
