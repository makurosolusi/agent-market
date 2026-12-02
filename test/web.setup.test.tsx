import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Wizard } from "../src/web/pages/setup.page.tsx";
import { SettingsForm } from "../src/web/pages/settings.page.tsx";

const status = { setUp: false, canSetUp: true, siteName: null, githubSignIn: false, localSignIn: false, signingKey: { keyId: "k1", publicKey: "cHVi", fingerprint: "aaaa:bbbb" } };

test("wizard opens on step 1 with site name, public URL and the first admin", () => {
  const html = renderToStaticMarkup(<Wizard status={status} token={null} />);
  expect(html).toContain('aria-current="step"');
  expect(html).toContain("1. Site and admin");
  expect(html).toContain('name="PUBLIC_ORIGIN"');
  expect(html).toContain("Admin password");
  expect(html).toContain(">Next<");
});

test("settings form never shows saved secrets and locks env-pinned fields", () => {
  const html = renderToStaticMarkup(<SettingsForm initial={{ values: { BUILDER_BASE_URL: "https://proxy.test", BUILDER_MODEL: "m" }, secrets: { ANTHROPIC_API_KEY: true, GITHUB_CLIENT_SECRET: false }, fromEnv: ["BUILDER_MODEL"] }} />);
  const tag = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0];
  expect(tag("ANTHROPIC_API_KEY")).toContain('value=""');
  expect(tag("ANTHROPIC_API_KEY")).toContain('placeholder="Saved; leave empty to keep"');
  expect(tag("GITHUB_CLIENT_SECRET")).not.toContain("Saved");
  expect(tag("BUILDER_MODEL")).toContain('disabled=""');
  expect(html).toContain("Set by the BUILDER_MODEL environment variable");
  expect(html).toContain("https://proxy.test");
});
