import { expect, test } from "bun:test";
import { loadMe } from "../src/web/lib/use.me.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { GOOGLE_CALLBACK_PATH as WEB_CALLBACK, GoogleStep } from "../src/web/components/google.step.tsx";
import { GOOGLE_CALLBACK_PATH } from "../src/auth/google.oidc.ts";
import { FinishWizard, GoogleFirst, SIGN_IN_HREF } from "../src/web/pages/setup.page.tsx";
import { SettingsForm } from "../src/web/pages/settings.page.tsx";

const status = { setUp: false, canSetUp: true, siteName: null, googleSignIn: false, githubSignIn: false, localSignIn: false, signingKey: { keyId: "k1", publicKey: "cHVi", fingerprint: "aaaa:bbbb" } };

test("wizard step 1 is Google sign-in: editable URL, redirect URI, click path, client fields; no local-password admin and no GitHub", () => {
  const html = renderToStaticMarkup(<GoogleFirst token={null} />);
  expect(html).toContain('aria-current="step"');
  expect(html).toMatch(/aria-current="step"[^>]*>1\. Google sign-in/);
  expect(html).toContain("2. Site");
  expect(html).toMatch(/<input[^>]*name="PUBLIC_ORIGIN"/);
  expect(html).toContain("/api/auth/callback/google</code>");
  expect(html).toContain("Google Auth Platform");
  expect(html).toMatch(/<input[^>]*name="GOOGLE_CLIENT_ID"/);
  expect(html).toContain(">Save<");
  expect(html).toContain("super admin");
  expect(html).not.toMatch(/password instead|Admin handle|name="password"|name="handle"/);
  expect(html).not.toContain("GitHub");
  expect(SIGN_IN_HREF).toBe("/auth/google/login?next=%2Fsetup");
});

test("after the sign-in the wizard continues as super admin with site, signing key and AI steps", () => {
  const html = renderToStaticMarkup(<FinishWizard status={status} initial={{ values: { PUBLIC_ORIGIN: "https://m.test" }, secrets: { ANTHROPIC_API_KEY: false }, fromEnv: [] }} />);
  expect(html).toContain("1. Google sign-in ✓");
  expect(html).toMatch(/aria-current="step"[^>]*>2\. Site/);
  expect(html).toContain('value="https://m.test"');
  expect(html).toContain('name="MARKET_NAME"');
  expect(html).toContain("Signed in as super admin");
});

test("Settings › Sign-in shows the redirect URI, the click path, a Test Google sign-in link and (super admin) the one-time link", () => {
  const initial = { values: { PUBLIC_ORIGIN: "https://market.example.com" }, secrets: { GOOGLE_CLIENT_SECRET: true }, fromEnv: [] };
  const html = renderToStaticMarkup(<SettingsForm initial={initial} canEditSignIn />);
  expect(html).toContain(">https://market.example.com/api/auth/callback/google</code>");
  expect(html).toContain("Publish app");
  expect(html).toMatch(/href="\/auth\/google\/login[^"]*"[^>]*>Test Google sign-in</);
  expect(html).toContain("Create one-time super admin link");
  expect(renderToStaticMarkup(<SettingsForm initial={initial} />)).not.toContain("Create one-time super admin link");
});

test("the redirect URI the wizard shows is the one the server sends to Google (Auth.js path)", () => {
  expect(WEB_CALLBACK).toBe(GOOGLE_CALLBACK_PATH);
  expect(GOOGLE_CALLBACK_PATH).toBe("/api/auth/callback/google");
});

test("Google step shows the exact redirect URI with a Copy button, the console click path and the client fields", () => {
  const html = renderToStaticMarkup(<GoogleStep origin="https://market.example.com/" v={{}} set={() => {}} />);
  expect(html).toContain(">https://market.example.com/api/auth/callback/google</code>");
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
  globalThis.fetch = (async (u: string) => { calls.push(String(u)); return Response.json({ user: null }); }) as unknown as typeof fetch;
  try {
    expect(await loadMe("/setup")).toBeNull();
    expect(calls).toEqual([]);
    expect(await loadMe("/market")).toBeNull();
    expect(calls.length).toBe(1);
  } finally { globalThis.fetch = real; }
});

test("Settings shows the Use-this-address notice to a super admin browsing from another origin", () => {
  const initial = { values: { PUBLIC_ORIGIN: "http://localhost:3000" }, secrets: {}, fromEnv: [] };
  const html = renderToStaticMarkup(<SettingsForm initial={initial} canEditSignIn current="https://agent-market.test" />);
  expect(html).toContain("Use https://agent-market.test");
  expect(renderToStaticMarkup(<SettingsForm initial={initial} current="https://agent-market.test" />)).not.toContain("Use https://agent-market.test");
  expect(renderToStaticMarkup(<SettingsForm initial={initial} canEditSignIn current="http://localhost:3000" />)).not.toContain("Use http");
});
