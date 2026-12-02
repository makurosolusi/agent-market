# agent-market

A small marketplace for Claude Code subagents. Authors publish an agent (an `agent.md` file plus metadata); the market lints and scans it, signs a manifest with Ed25519 and serves it. claude-manager hires agents from here and verifies the signature and checksum before it installs anything.

- **Read API** under `/v1` (agents, signed manifests, files, a signed index with a revoked list). The wire contract is in [docs/contract.md](docs/contract.md); the code in `src/contract/` is the source of truth.
- **Authors** sign in with Google (or a break-glass password account), write an agent by hand or with the AI builder, pick an icon, publish versions and yank them if needed.
- **Admins** work through a review queue, reports and a moderation log in the web UI.
- **Web UI** (React, path routes): Browse, agent detail, Build, Bots (the 30 robot faces agent icons use; the kit in `src/web/bots` is synced from claude-manager, do not edit it here), My agents, Moderation, Settings (admins), About and privacy.

Agents run with your tools. Review before hiring.

## Run locally

Requires [Bun](https://bun.sh).

```sh
bun install
bun run start                         # http://localhost:3000, no .env needed
```

### First-run setup wizard

Until the market is set up, every page redirects to `/setup`. The wizard asks for:

1. **Site**: site name and public URL (prefilled from your browser).
2. **Google sign-in**: the redirect URI to register and the Google client ID and secret (steps below). Or tick "use a local password instead" to create a password super admin for offline or localhost use.
3. **Signing key**: generated on first start into `<data dir>/signing-key.json` (owner-only file). The wizard shows its key id, public key and fingerprint.
4. **AI builder** (optional): API base URL (the Anthropic API or any compatible proxy; requests go to `<base URL>/v1/messages`), API key, model, whether the key goes in `x-api-key` or `Authorization: Bearer`, daily caps and prices. **Test connection** makes one 1-token call. Skipped, the builder answers 503 and the manual editor still works.

Only someone on the server itself can run the wizard: requests from `localhost` without reverse-proxy headers, or with the one-time setup link (`/setup?token=…`) that the server prints to its console at start. After setup, `/setup` refuses changes; admins change the same values on the **Settings** page (`/admin/settings`). Sign-in settings (Google, GitHub, password login) can only be changed by a super admin; every change is written to the audit log by key name, never by value.

Settings live in the `settings` table of the database, which the server keeps owner-only (mode 0600). Secrets (AI key, Google and GitHub secrets) are never returned by any API, only whether they are set.

### Accounts and sign-in

People sign in with Google. One-time setup in the Google Cloud console (the wizard shows the same steps and your exact redirect URI):

1. Create a project, then **Google Auth Platform**: register the app (**Branding**, **Audience** = External) and **Publish app** (while it is in "Testing" only listed test users can sign in).
2. **Clients**, **Create client**, type **Web application**, and add the authorized redirect URI `<public URL>/auth/google/callback` (for example `https://market.example.com/auth/google/callback`).
3. Paste the client ID and secret into the wizard (or, later, **Settings** as a super admin). Changes at Google can take a few minutes to apply.

When the wizard finishes it shows **Sign in with Google to become super admin**: the first Google sign-in from that browser becomes the super admin (a one-time claim; if you lose it, restarting the server while there is no super admin prints a new claim link). Everyone else who signs in is a `user`.

**Break-glass password login.** A password account (handle plus a password of at least 10 characters, hashed with `Bun.password`) signs in at `/login`. Created in the wizard ("use a local password instead") or by an admin under **Settings, Accounts** (`POST /v1/admin/users`). Turn it off with `LOCAL_LOGIN=off`; it is on by default only while password accounts exist.

**Recovering access from the server shell** (shell access is the trust root):

```sh
bun scripts/users.ts promote <email|handle> <user|admin|super_admin>
bun scripts/users.ts unban <email|handle>      # uses MARKET_DB_PATH (default data/market.db)
```

GitHub sign-in is kept but off: `/auth/github/*` answers 404 unless `GITHUB_LOGIN=on` is set (env var or stored setting) together with `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`; the callback URL is then `<public URL>/auth/github/callback`.

### Roles and pages

| Role | Can do |
|---|---|
| `user` | Browse, hire, review, build and publish bots, manage their own profile |
| `admin` | Everything a user can, plus moderate (review queue, reports, hide, yank), edit featured bots and categories, change non-sign-in settings |
| `super_admin` | Everything an admin can, plus `/dev` (users, team, flags, system, logs) and sign-in settings |

| Page | Who |
|---|---|
| `/` | Everyone: landing page |
| `/market`, `/market/<author>/<bot>`, `/bots`, `/about` | Everyone |
| `/login` | Everyone; `/setup` only while the market is not set up |
| `/build`, `/profile` (overview, bots, hires, tokens, privacy) | Signed-in users |
| `/admin` (overview, review queue, reports, audit log, featured, categories, settings) | `admin`, `super_admin` |
| `/dev` (users, flags, system, logs) | `super_admin` |

After sign-in a user lands on `/market`, an admin or super admin on `/admin`. A page the role may not open shows a 403 page; the API enforces the same rules. `GET /v1/status` (public) tells whether maintenance mode is on; the site then shows a banner.

### Environment overrides (optional)

No variable is required. A non-empty variable overrides the stored setting, and Settings shows that field as read-only. A deployment that sets `PUBLIC_ORIGIN` counts as set up and skips the wizard, as before. All names are in `.env.example`; Bun loads `.env` automatically.

| Variable | Overrides |
|---|---|
| `MARKET_DB_PATH` | SQLite file (default `data/market.db`). The signing key and uploaded icons live next to it |
| `MARKET_SIGNING_KEY_FILE` (or `MARKET_SIGNING_KEY_JSON`) | Use this signing key instead of `<data dir>/signing-key.json`. Keep it outside the repo |
| `PUBLIC_ORIGIN`, `MARKET_NAME` | Public URL and site name |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `LOCAL_LOGIN` (`on` or `off`) | Google sign-in and the password break-glass login |
| `GITHUB_LOGIN` (`on`), `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in, off unless `GITHUB_LOGIN=on` |
| `ANTHROPIC_API_KEY`, `BUILDER_BASE_URL`, `BUILDER_AUTH_HEADER` (`x-api-key` or `bearer`), `BUILDER_MODEL` | AI builder endpoint, key and model. `BUILDER_API_URL` (a full Messages URL) wins over `BUILDER_BASE_URL` |
| `BUILDER_USER_DAILY_DRAFTS`, `BUILDER_DAILY_USD_CAP`, `BUILDER_MAX_OUTPUT_TOKENS`, `BUILDER_PRICE_IN_PER_MTOK`, `BUILDER_PRICE_OUT_PER_MTOK` | Builder caps and prices (defaults in `src/builder/builder.limits.ts`) |
| `PORT`, `MARKET_MIN_CLIENT_VERSION` | Server port (3000) and the oldest client version served (env only) |

Roles are managed in `/dev/users` by a super admin, or from the shell with `scripts/users.ts` (see above).

### Seeding and keys

- `bun scripts/seed.ts <packages dir> [--db <path>]` imports agent packages (`agent.md` + `market.json`, see `fixtures/packages/`), signs them and lists them in the database (default `MARKET_DB_PATH`, else `data/market.db`), so `bun start` shows a browsable local market. Signs with the same key as the server: `MARKET_SIGNING_KEY_FILE` when set, else `signing-key.json` next to the database (created if missing), so no env is needed. Re-running skips versions already present. `--out <dir>` writes signed manifest files instead.
- `bun scripts/keys.ts rotate --from <old key file>` rotates the signing key; the new key carries a signature from the old one so clients that pinned the old key accept it.
- `bun run fixtures` regenerates the deterministic contract fixtures. Never edit `fixtures/` by hand.

### Test and type-check

```sh
bun test
bun run typecheck
```

## Layout

`src/db` repositories and schema · `src/api` read routes · `src/auth` GitHub OAuth, sessions, tokens · `src/publish` lint, scan, publish, yank, admin · `src/social` reviews, comments, reports · `src/builder` AI builder · `src/icons` PNG sanitiser and icon routes · `src/signing` keys and manifests · `src/web` the UI.

## Privacy

Download counts are public. Names appear in "Hired by" only if the user opts in. No IP addresses are stored. Details are on the About page in the UI.
