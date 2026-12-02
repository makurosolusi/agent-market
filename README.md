# agent-market

A small marketplace for Claude Code subagents. Authors publish an agent (an `agent.md` file plus metadata); the market lints and scans it, signs a manifest with Ed25519 and serves it. claude-manager hires agents from here and verifies the signature and checksum before it installs anything.

- **Read API** under `/v1` (agents, signed manifests, files, a signed index with a revoked list). The wire contract is in [docs/contract.md](docs/contract.md); the code in `src/contract/` is the source of truth.
- **Authors** sign in with a local account (GitHub sign-in is coming later), write an agent by hand or with the AI builder, pick an icon, publish versions and yank them if needed.
- **Moderators** work through a review queue, reports and a moderation log in the web UI.
- **Web UI** (React, hash routes): Browse, agent detail, Build, Bots (the 30 robot faces agent icons use; the kit in `src/web/bots` is synced from claude-manager, do not edit it here), My agents, Moderation, Settings (admins), About and privacy.

Agents run with your tools. Review before hiring.

## Run locally

Requires [Bun](https://bun.sh).

```sh
bun install
bun run start                         # http://localhost:3000, no .env needed
```

### First-run setup wizard

Until the market is set up, every page redirects to `/setup`. The wizard asks for:

1. **Site and admin**: site name, public URL (prefilled from your browser) and a local admin (handle + password, hashed with `Bun.password`). The admin is required: GitHub sign-in is off for now.
2. **Signing key**: generated on first start into `<data dir>/signing-key.json` (owner-only file). The wizard shows its key id, public key and fingerprint.
3. **AI builder** (optional): API base URL (the Anthropic API or any compatible proxy; requests go to `<base URL>/v1/messages`), API key, model, whether the key goes in `x-api-key` or `Authorization: Bearer`, daily caps and prices. **Test connection** makes one 1-token call. Skipped, the builder answers 503 and the manual editor still works.

Only someone on the server itself can run the wizard: requests from `localhost` without reverse-proxy headers, or with the one-time setup link (`/setup?token=…`) that the server prints to its console at start. After setup, `/setup` refuses changes; admins change the same values on the **Settings** page (`#/settings`).

Settings live in the `settings` table of the database, which the server keeps owner-only (mode 0600). Secrets (AI key, GitHub secret) are never returned by any API, only whether they are set.

### Accounts and sign-in

GitHub sign-in is **coming later** (it needs your own GitHub OAuth app). Until then everyone signs in at `#/login` with a handle and password. The admin you create in the wizard can add author accounts under **Settings, Accounts** (handle plus a password of at least 10 characters, hashed with `Bun.password`), or with `POST /v1/admin/users` as an admin. Authors then sign in and publish in the web UI; API tokens for CLI publishing work for local accounts the same as before (`POST /v1/me/tokens` with the session).

The GitHub code is kept but off: `/auth/github/*` answers 404 unless `GITHUB_LOGIN=on` is set (env var or stored setting) together with `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`; the callback URL is then `<public URL>/auth/github/callback`.

### Environment overrides (optional)

No variable is required. A non-empty variable overrides the stored setting, and Settings shows that field as read-only. A deployment that sets `PUBLIC_ORIGIN` counts as set up and skips the wizard, as before. All names are in `.env.example`; Bun loads `.env` automatically.

| Variable | Overrides |
|---|---|
| `MARKET_DB_PATH` | SQLite file (default `data/market.db`). The signing key and uploaded icons live next to it |
| `MARKET_SIGNING_KEY_FILE` (or `MARKET_SIGNING_KEY_JSON`) | Use this signing key instead of `<data dir>/signing-key.json`. Keep it outside the repo |
| `PUBLIC_ORIGIN`, `MARKET_NAME` | Public URL and site name |
| `GITHUB_LOGIN` (`on`), `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in, off unless `GITHUB_LOGIN=on` (coming later) |
| `ANTHROPIC_API_KEY`, `BUILDER_BASE_URL`, `BUILDER_AUTH_HEADER` (`x-api-key` or `bearer`), `BUILDER_MODEL` | AI builder endpoint, key and model. `BUILDER_API_URL` (a full Messages URL) wins over `BUILDER_BASE_URL` |
| `BUILDER_USER_DAILY_DRAFTS`, `BUILDER_DAILY_USD_CAP`, `BUILDER_MAX_OUTPUT_TOKENS`, `BUILDER_PRICE_IN_PER_MTOK`, `BUILDER_PRICE_OUT_PER_MTOK` | Builder caps and prices (defaults in `src/builder/builder.limits.ts`) |
| `PORT`, `MARKET_MIN_CLIENT_VERSION` | Server port (3000) and the oldest client version served (env only) |

To make someone a moderator, set `role` to `moderator` (or `admin`) on their row in the `users` table; the Moderation page then appears for them.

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
