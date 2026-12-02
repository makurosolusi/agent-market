import { expect, test } from "bun:test";
import { loadMe } from "../src/web/lib/use.me.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { GoogleStep } from "../src/web/components/google.step.tsx";
import { Wizard } from "../src/web/pages/setup.page.tsx";
import { SettingsForm } from "../src/web/pages/settings.page.tsx";

const status = { setUp: false, canSetUp: true, siteName: null, googleSignIn: false, githubSignIn: false, localSignIn: false, signingKey: { keyId: "k1", publicKey: "cHVi", fingerprint: "aaaa:bbbb" } };

test("wizard opens on step 1 (site name, public URL) and lists the Google sign-in step; no GitHub", () => {
  const html = renderToStaticMarkup(<Wizard status={status} token={null} />);
  expect(html).toContain('aria-current="step"');
  expect(html).toContain("1. Site");
  expect(html).toContain("2. Google sign-in");
  expect(html).toContain('name="PUBLIC_ORIGIN"');
  expect(html).toContain(">Next<");
  expect(html).not.toContain("GitHub");
});

test("Google step shows the exact redirect URI with a Copy button, the console click path and the client fields", () => {
  const html = renderToStaticMarkup(<GoogleStep origin="https://market.example.com/" v={{}} set={() => {}} />);
  expect(html).toContain(">https://market.example.com/auth/google/callback</code>");
  expect(html).toContain('aria-label="Copy redirect URI"');
  expect(html).toContain("Google Auth Platform");
  expect(html).toContain("Publish app");
  expect(html).toContain("Web application");
  expect(html).toMatch(/<input[^>]*name="GOOGLE_CLIENT_ID"/);
  expect(html).toMatch(/<input[^>]*name="GOOGLE_CLIENT_SECRET"[^>]*type="password"|<input[^>]*type="password"[^>]*name="GOOGLE_CLIENT_SECRET"/);
});

test("settings form never shows saved secrets and locks env-pinned fields", () => {
  const html = renderToStaticMarkup(<SettingsForm initial={{ values: { BUILDER_BASE_URL: "https://proxy.test", BUILDER_MODEL: "m" }, secrets: { ANTHROPIC_API_KEY: true, GITHUB_CLIENT_SECRET: false }, fromEnv: ["BUILDER_MODEL"] }} />);
  const tag = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0];
  expect(tag("ANTHROPIC_API_KEY")).toContain('value=""');
  expect(tag("ANTHROPIC_API_KEY")).toContain('placeholder="Saved; leave empty to keep"');
  expect(html).not.toContain("GITHUB_CLIENT_SECRET"); // GitHub sign-in is hidden for now
  expect(html).not.toContain("GitHub");
  expect(html).toContain("Create account"); // local author accounts are created here
  expect(tag("BUILDER_MODEL")).toContain('disabled=""');
  expect(html).toContain("Set by the BUILDER_MODEL environment variable");
  expect(html).toContain("https://proxy.test");
});

test("loadMe skips /v1/me on /setup (no 503 noise) and asks the API elsewhere", async () => {
  const calls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => { calls.push(String(u)); return new Response(null, { status: 401 }); }) as unknown as typeof fetch;
  try {
    expect(await loadMe("/setup")).toBeNull();
    expect(calls).toEqual([]);
    expect(await loadMe("/market")).toBeNull();
    expect(calls.length).toBe(1);
  } finally { globalThis.fetch = real; }
});
