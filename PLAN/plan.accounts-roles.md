# Plan: accounts, roles, Google sign-in and the app shell

Status: plan, not started. Input: owner order 2026-12-02. Stack unchanged; no new dependency (OIDC and RS256 via `fetch` + Web Crypto). No `.env` needed: new settings live in the `settings` table, env only overrides.

## 1. Roles and access

Three roles: `user`, `admin`, `super_admin`. Every signed-in, active account can create and publish bots (unchanged; the builder and `POST /v1/agents` already only need a session).

Migration of existing rows: `moderator` → `admin`; `admin` → `super_admin` (today only the wizard's local admin or the "first GitHub sign-in" fallback is `admin`). Role checks move to one helper, `src/auth/roles.ts`: `isAdmin(u)` (admin or super_admin, replaces every `role === "moderator" || role === "admin"`), `isSuperAdmin(u)`, `canOpen(u, path)`, `homeFor(u)`.

| Path | Anonymous | user | admin | super_admin |
|---|---|---|---|---|
| `/` landing, `/about`, `/bots` | yes | yes | yes | yes |
| `/market`, `/market/:author/:slug` | browse only | + hire, review, comment, report | same | same |
| `/build` (AI builder + manual editor) | → `/login?next=` | yes | yes | yes |
| `/profile/*` | → `/login?next=` | yes | yes | yes |
| `/admin/*` | → `/login?next=` | 403 page | yes | yes |
| `/admin/settings` › Team (add admin / super_admin) | | | no | yes |
| `/dev/*` | → `/login?next=` | 403 page | 403 page | yes |
| `/login` | yes | → home | → home | → home |
| `/setup` | until set up only | | | |

Post-login redirect: a same-origin `next` path the role may open wins; otherwise `homeFor`: user → `/market`, admin → `/admin`, super_admin → `/admin` (Dev is one click away in the account menu). `/` stays the landing page for everyone; signed-in visitors see "Open market" instead of "Sign in".

Admins cannot act on super_admins. Only super_admins change roles.

## 2. Google sign-in (OIDC authorization code flow)

Verified 2026-12-02:
- Discovery: https://accounts.google.com/.well-known/openid-configuration. `authorization_endpoint` `https://accounts.google.com/o/oauth2/v2/auth`, `token_endpoint` `https://oauth2.googleapis.com/token`, `userinfo_endpoint` `https://openidconnect.googleapis.com/v1/userinfo`, `jwks_uri` `https://www.googleapis.com/oauth2/v3/certs`, `code_challenge_methods_supported` `plain`, `S256`; scopes `openid email profile`; claims include `sub`, `email`, `email_verified`, `name`, `picture`.
- Validation rules: https://developers.google.com/identity/openid-connect/openid-connect. Verify the signature with keys from `jwks_uri`, caching them per the HTTP cache headers; `iss` is exactly `https://accounts.google.com` or `accounts.google.com`; `aud` = our client id; `exp` in the future; `sub` is the stable id (never use email as the key; email can change); `picture` only comes with `profile` and may be missing; redirect URI must match exactly, HTTPS except localhost.
- Web clients: https://developers.google.com/identity/protocols/oauth2/web-server, https://support.google.com/cloud/answer/15549257 (redirect URI changes take 5 min to hours).
- PKCE `S256` is in discovery but not documented for web clients; we send it, T2 checks once against real Google (risks).

Flow (new `src/auth/google.oidc.ts`, `src/auth/jwks.cache.ts`, routes in `auth.routes.ts` next to the GitHub ones):
1. `GET /auth/google/login?next=/path`: random `state`, `nonce`, PKCE verifier. They go into the existing `__Host-oauth_tx` cookie (10 min, HttpOnly, Secure, SameSite=Lax) together with `next`. Redirect to the authorization endpoint with `response_type=code`, `scope=openid email profile`, `state`, `nonce`, `code_challenge` (S256) and `prompt=select_account`.
2. `GET /auth/google/callback`: check that `state` matches the cookie. Exchange the code at the token endpoint (client id + secret + verifier). Verify the `id_token`: RS256 signature (Web Crypto `RSASSA-PKCS1-v1_5`/SHA-256, key looked up by `kid`), `iss`, `aud`, `exp` (60 s leeway) and `nonce`. Require `email_verified === true`, else 403 `email_unverified`. The JWKS cache honours `Cache-Control: max-age` and refetches once on an unknown `kid`, at most once a minute.
3. Upsert the user by `google_sub`, refreshing `email`, `display_name` and the avatar. Refuse a banned or deactivated account (403 with a page that says so). Rotate the session (new id), set `__Host-session` and redirect to `next` or `homeFor`.
4. Google access/refresh tokens are never stored (identity only), so logout needs no Google revocation.

**Handle:** Google has no username, so the handle comes from the email local part, slugified and made unique with a `-2` suffix. Users can change it in /profile **until their first published version**. After that it is frozen, because it is part of `author/slug` ids that claude-manager has installed.

**Avatar: proxied and cached, not hot-linked.** At sign-in the server fetches `picture` (Google host only, 10 s, ≤ 256 KB, image/*), stores `data/avatars/<sha256>`, serves `/assets/avatars/<sha256>` with icon headers. Keeps visitor IPs from Google, CSP stays `img-src 'self'`. Refetched only when the URL changes; no picture → bot face by user id.

**Settings:** new keys `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (secret, in `SECRET_KEYS`, never returned). Google sign-in is on when both are set.

**Wizard** (`/setup`, steps): 1 Site (name, public URL) → 2 **Google sign-in** → 3 Signing key → 4 AI builder (optional) → Finish.
- Step 2: redirect URI `<public URL>/auth/google/callback` with Copy, the click path below, client id + secret fields.
- Finish shows **Sign in with Google to become super admin**.
- **First-sign-in claim, bound to the wizard browser:** Finish sets a one-time `__Host-setup_claim` cookie (hash stored as setting `SUPER_ADMIN_CLAIM`, 24 h). The first Google callback that presents it becomes `super_admin`, and the claim is deleted in the same transaction. A stranger who signs in first only becomes a `user`. If the cookie is lost, the server console prints a fresh claim link at start while no super_admin exists, the same mechanism as today's setup token.
- Skip option for offline/localhost dev: "Use a local password instead", which is today's local admin, created as `super_admin`.

Owner click path to create the Google client (the only manual step):
1. Open https://console.cloud.google.com/ and create or select a project.
2. Go to **Google Auth Platform**. The first visit asks to register the app: **Branding** (app name, support email, developer email), **Audience** = External, then Create.
3. **Audience** → **Publish app** (status "In production"). While in "Testing", only listed test users can sign in. `openid email profile` are basic scopes and need no verification review.
4. **Clients** → **Create client** → Application type **Web application** → name it → **Authorized redirect URIs** → **Add URI**, paste the URI from the wizard (for example `https://market.example.com/auth/google/callback`; local dev: `http://localhost:3000/auth/google/callback`) → **Create**.
5. Copy the **Client ID** and **Client secret** into the wizard. The secret is shown in full only once; download the JSON if you want a copy.

**Break-glass (recommended):** local password login becomes a fallback setting `LOCAL_LOGIN`, off on fresh installs, auto-on for upgraded installs that have local accounts (no lockout). Local accounts can **Connect Google** in /profile (password then deleted). Recovery is shell-only: `bun scripts/users.ts promote <email|handle> super_admin` / `unban <handle>`; shell access is already the trust root. GitHub stays behind `GITHUB_LOGIN=on`.

**Logout:** menu → Sign out → existing `POST /auth/logout` (deletes session row, clears cookie) → `/`. New `POST /auth/logout-all`. Role change, ban, deactivate, delete revoke the user's sessions and API tokens.

## 3. Routing and information architecture

Hash routes go away. Real paths are served by `Bun.serve` HTML routes (`server.ts`): `/`, `/market`, `/market/*`, `/build`, `/profile`, `/profile/*`, `/admin`, `/admin/*`, `/dev`, `/dev/*`, `/bots`, `/about`, `/login`, `/setup`, all mapped to the same `index.html` bundle. Any other path gets the SPA 404 page. Specific API routes keep winning over the page routes. Old `#/agents/a/s`, `#/my-agents` and `#/settings` links are rewritten on the client to `/market/a/s`, `/profile/bots` and `/admin/settings`.

Client router: `src/web/lib/path.route.ts`, about 40 lines (`history.pushState`, `popstate`, a `<Link>` that intercepts plain left clicks), replacing `hash.route.ts`. No router dependency.

Guards:
- **Server (real protection):** every `/v1/admin/*`, `/v1/dev/*`, `/v1/me/*` handler checks session + role. The HTML shell holds no data.
- **Page guard:** T3 checks (`node_modules/bun-types/docs`) whether a route handler can return the HTML bundle after a session check; if yes, 302 `/login?next=` / 403 server-side, if not the client guard suffices.
- **Client:** `<RequireRole>` → skeleton, then redirect or 403.

**Landing `/`:** hero ("Hire ready-made Claude Code agents", bot faces, CTAs **Browse the market** / **Build your own**); how it works (Find, Check, Hire from claude-manager); featured bots; top categories; trust strip (signed, scanned, yanks reach clients); footer.

**`/market` (app-store style):**
search, category chips (`GET /v1/categories`), rows Featured / Top downloads / Recently updated / Top rated, then the grid with cursor "Load more". Cards: bot face, title, author, summary, rating, downloads, risk badge. Detail `/market/:author/:slug`: header (big face, author, Hire) + tabs Overview, Versions, Reviews, Comments.

## 4. /profile

Tabs: **Overview**, **My bots**, **Hires**, **API tokens**, **Privacy & security**.
- **Overview:** avatar (Google), display name (editable), handle (editable until first publish), email (private, never in public APIs).
- **My bots:** drafts, published and in-review agents with versions (existing `GET /v1/me/agents`); "New bot" → `/build`.
- **Hires:** `GET /v1/me/hires` (new, paginated).
- **API tokens:** existing `/v1/me/tokens`, shown once, scopes, revoke.
- **Privacy & security:** "Show my hires publicly" (exists), Connect Google (local accounts), Sign out everywhere, **Delete account** (existing `DELETE /v1/me`; type your handle to confirm; refused for the last super_admin).

## 5. /admin (admin + super_admin)

Left nav: Overview, Review queue, Reports, Audit log, Featured, Categories, Settings (existing moderation panels move here).
- **Featured:** pick agents, set the order. New `featured` table, `GET /v1/featured` (public, additive).
- **Categories:** label, bot face, order, hidden. New `categories` table seeded from `src/web/lib/categories.ts`; `GET /v1/categories` (public, additive). `category` stays a free string.
- **Settings:** site name/URL; AI builder fields (existing, key write-only, Test connection); sign-in (Google id/secret + redirect URI, local-login, GitHub flag).
- **Team** (super_admin only): add admin/super_admin by email; not yet signed in → `role_invites` row applied at first verified Google sign-in.

## 6. /dev (super_admin only)

- **Users:** search (handle, name, email), filter by role and status, paginated (50 per page).
  - Actions: ban/unban (reason), deactivate/reactivate, delete (existing anonymising `deleteAccount`), set role, sign out everywhere. Drawer: agents, reports, audit trail.
  - **Last-super-admin guard:** one transaction refuses demote/ban/deactivate/delete of the only active super_admin (409 `last_super_admin`).
  - **Banned:** sign-in blocked by `google_sub`, sessions/tokens revoked, agents unlisted, reviews/comments hidden. **Deactivated:** sign-in blocked, sessions/tokens revoked, content stays.
- **Audit:** role/status/settings changes go to the existing append-only `moderation_log` (`target_kind` `user`/`setting`; settings log key names, never values), renamed "Audit log" in the UI.
- **Logs:** in-memory ring buffer (2,000 `console.*` lines + 5xx/uncaught errors with method, path, user id; no bodies/PII), filter + 5 s refresh. `ponytail:` lost on restart; file later if needed.
- **System:** version, Bun, uptime, DB size, migrations (`user_version`/`MIGRATIONS.length`), signing keys, settings source (DB/env).
- **Flags:** `GITHUB_LOGIN`, `LOCAL_LOGIN`, `MAINTENANCE` (writes 503 except super_admin, banner), builder on/off; env overrides shown read-only.
- **Maintenance:** backup now (`VACUUM INTO data/backups/`), prune expired sessions.

## 7. Data model (migration 6, append-only, idempotent)

**Users rebuild.** SQLite can't change a CHECK in place, so `users` is rebuilt with the 12-step copy pattern, the same as migration 2. Because `users` is the parent of many foreign keys, this entry must run with `PRAGMA foreign_keys = OFF` outside the transaction and finish with `PRAGMA foreign_key_check`. T1 extends `migrate()` with an `{ sql, foreignKeysOff: true }` entry form; the plain-string entries stay valid.
- New `users` columns: `github_id` nullable, `google_sub TEXT UNIQUE`, `email` (verified, private), `handle_locked_at`, `ban_reason`, `deactivated_at`, `last_login_at`; `role CHECK IN ('user','admin','super_admin')`.
- Copy maps `CASE role WHEN 'moderator' THEN 'admin' WHEN 'admin' THEN 'super_admin' ELSE 'user' END` (comment says why); `DROP TABLE IF EXISTS users_new` first for re-runs.
- Index `users (role, id)`, `users (email)`.

**New tables (IF NOT EXISTS):**
- `role_invites (email PRIMARY KEY, role, invited_by, created_at)`
- `featured (agent_id PRIMARY KEY, rank, added_by, added_at)`
- `categories (slug PRIMARY KEY, label, bot_icon, sort, hidden_at)`, seeded with `INSERT OR IGNORE`

**Sessions:** no schema change (already hashed random ids, 30-day TTL, `__Host-session` Secure/HttpOnly/SameSite=Lax, Origin CSRF check). New: `deleteSessionsForUser(userId)`, hourly prune.

**Settings keys:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `LOCAL_LOGIN`, `MAINTENANCE` (editable); `SUPER_ADMIN_CLAIM` (internal).

## 8. UI/UX standard

- **Shared shell** `site.shell.tsx` replaces `app.header.tsx`:
  - Logo, search (on /market), nav Market · Build · Bots.
  - Signed out: **Sign in** button.
  - Signed in: avatar button → menu with name + email, Profile, My bots, Admin (admin+), Dev (super_admin), theme, **Sign out**.
  - /admin and /dev get a left sidebar that becomes a top select at 375 px.
- Loading skeleton, empty state with CTA, error with Retry, 403/404 pages (existing `state.views.tsx`).
- 375 px first, 44 px targets, visible focus, menu with Esc/arrows, labelled inputs, `aria-live` toasts, AA contrast both themes.
- Destructive actions: confirm dialog naming the target; ban/delete need a reason or typed handle.
- Bot faces everywhere: icons, avatar fallback, empty states, hero, category chips.

## 9. Contract compatibility (claude-manager)

Unchanged: `/.well-known/agent-market.json`, `/v1/agents*`, the manifest, file, `/v1/index`, signatures and fixtures. Additive only:
- `GET /v1/categories`, `GET /v1/featured`
- `GET /v1/me` gains `email` and `avatarUrl`; role values become `user|admin|super_admin` (web-only field; documented in the Market API section, not the client contract)
- `/v1/me/hires`, `/v1/dev/*`, `/auth/google/*`, `/assets/avatars/*`

`/v1/admin/*` paths are kept; `moderator` callers no longer exist after the migration. API tokens for CLI publishing are unchanged. `docs/contract.md` gets the additions; no `apiVersion` change.

## 10. Tasks (one branch `feature/accounts-roles`, 2 waves, exclusive file ownership)

**Wave 1 (parallel):**
- **T1 DB + roles**
  - Owns `src/db/*`, `src/auth/auth.store.ts`, `src/auth/roles.ts` (new), the role-check lines in `src/publish/admin.api.ts`, `publish.api.ts` and `src/social/feedback.write.api.ts`, `test/db.*`, `test/auth.memory.store.ts`.
  - Tests: v5 DB with moderator/admin/user rows migrates to the right roles, passes `foreign_key_check`, re-run no-op; last-super-admin guard; invites; `canOpen` table.
- **T3 Routing + shell + landing + market**
  - Owns `src/server.ts`, `src/web/app.tsx`, `src/web/main.tsx`, `src/web/lib/path.route.ts` (replaces `hash.route.ts`), `src/web/components/site.shell.tsx`, `account.menu.tsx`, `require.role.tsx`, `src/web/pages/landing.page.tsx`, `market.page.tsx`, `browse/detail/login/about/bots/builder` pages, `test/web.render.test.tsx`, `test/server.wiring.test.ts`.
  - Tests: each path serves HTML; legacy hash redirect; anonymous /profile → /login?next; menu items per role.

**Wave 2 (parallel, after T1 merges):**
- **T2 Google sign-in + wizard**
  - Owns `src/auth/google.oidc.ts`, `jwks.cache.ts`, `avatar.store.ts`, `auth.routes.ts`, `auth.config.ts`, `src/settings/*`, `src/web/pages/setup.page.tsx`, `scripts/users.ts`, `test/stub.oidc.ts`, `test/auth.google.test.ts`, `test/setup.wizard.test.ts`.
  - Tests via the stub provider (test RSA key + JWKS through injected `fetch`, no real Google): happy path; bad state/nonce/aud/iss/exp; unknown-kid refetch; unverified email; banned refused; claim → super_admin exactly once, no claim → user; avatar capped.
- **T4 /profile + me API**
  - Owns `src/api/me.api.ts`, `src/web/pages/profile/*`, `src/web/components/profile.*`, `test/api.account.test.ts`, `test/web.profile.test.tsx`.
  - Tests: hires pagination, handle change refused after publish, logout-all, delete refused for the last super_admin.
- **T5 /admin + /dev**
  - Owns `src/api/router.api.ts`, `src/dev/*` (new: `users.api.ts`, `system.api.ts`, `logs.buffer.ts`, `flags.api.ts`), `src/admin/featured.api.ts`, `src/admin/categories.api.ts`, `src/web/pages/admin/*`, `src/web/pages/dev/*`, `mod.panels.tsx`, `settings.fields.tsx`, `accounts.panel.tsx`, `test/dev.users.test.ts`, `test/admin.catalog.test.ts`, `test/web.moderation.test.tsx`.
  - Tests: admin 403 on `/v1/dev/*`, user 403 on `/v1/admin/*`; ban revokes sessions + tokens; audit row per action; maintenance blocks writes; no emails in logs. T5 also wires T2's `handleAvatar` and T4's new me routes in `router.api.ts` (names fixed here).

**After:** manager writes README, `docs/contract.md` additions, CHANGELOG. Every task: `bun test` + `bun run typecheck` green, file limits kept.

**Browser QA** (isolated profile; stub OIDC via `bun test/stub.oidc.ts` + env-only `OIDC_ISSUER_OVERRIDE`, refused when `NODE_ENV=production`):
- Fresh DB → wizard → stub sign-in → /admin as super_admin; second account → user → /market, /admin 403.
- Promote in /dev › Users → session revoked → re-sign-in → /admin. Demote last super_admin refused. Ban → sign-in refused.
- Sign out → `/`, cookie gone. 375 px, keyboard-only menu, both themes. Old `#/agents/...` redirects. `test/contract.*` pass.

## 11. Risks

- PKCE undocumented for Google web clients: if rejected, drop it (state + nonce + secret remain). T2 checks once against real Google.
- Users rebuild touches every FK: server runs `VACUUM INTO` backup before migration 6.
- Claim race: browser-bound claim cookie; console prints a claim link if lost.
- Existing local accounts keep working while `LOCAL_LOGIN` is on; prompt them to Connect Google.
- Google app left in "Testing" blocks other users; wizard and README say to publish it.
