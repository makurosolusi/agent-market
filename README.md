# agent-market

A small marketplace for Claude Code subagents. Authors publish an agent (an `agent.md` file plus metadata); the market lints and scans it, signs a manifest with Ed25519 and serves it. claude-manager hires agents from here and verifies the signature and checksum before it installs anything.

- **Read API** under `/v1` (agents, signed manifests, files, a signed index with a revoked list). The wire contract is in [docs/contract.md](docs/contract.md); the code in `src/contract/` is the source of truth.
- **Authors** sign in with GitHub, write an agent by hand or with the AI builder, pick an icon, publish versions and yank them if needed.
- **Moderators** work through a review queue, reports and a moderation log in the web UI.
- **Web UI** (React, hash routes): Browse, agent detail, Build, My agents, Moderation, About and privacy.

Agents run with your tools. Review before hiring.

## Run locally

Requires [Bun](https://bun.sh).

```sh
bun install
bun scripts/keys.ts generate          # prints the public key, writes the private key to ~/.agent-market/keys/
cp .env.example .env                  # then fill in the values below
bun run start                         # http://localhost:3000
```

Bun loads `.env` automatically. Variables (all names are in `.env.example`):

| Variable | Needed for |
|---|---|
| `MARKET_SIGNING_KEY_FILE` (or `MARKET_SIGNING_KEY_JSON`) | Required: the signing key. Keep it outside the repo |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_ORIGIN` | Sign-in. Without them the read API works and sign-in answers 503. Create a GitHub OAuth app whose callback is `<PUBLIC_ORIGIN>/auth/github/callback` |
| `MARKET_DB_PATH` | SQLite file (default `data/market.db`). Uploaded icons live next to it in `icons/` |
| `PORT`, `MARKET_NAME`, `MARKET_MIN_CLIENT_VERSION` | Server port (3000), the name in `.well-known`, the oldest client version served |
| `ANTHROPIC_API_KEY` | The AI builder. Without it the builder answers 503 and the manual editor still works |
| `BUILDER_MODEL`, `BUILDER_USER_DAILY_DRAFTS`, `BUILDER_DAILY_USD_CAP`, `BUILDER_MAX_OUTPUT_TOKENS`, `BUILDER_PRICE_IN_PER_MTOK`, `BUILDER_PRICE_OUT_PER_MTOK`, `BUILDER_API_URL` | Builder model and caps (defaults in `src/builder/builder.limits.ts`) |

To make someone a moderator, set `role` to `moderator` (or `admin`) on their row in the `users` table; the Moderation page then appears for them.

### Seeding and keys

- `bun scripts/seed.ts <packages dir> [--db <path>]` imports agent packages (`agent.md` + `market.json`, see `fixtures/packages/`), signs them and lists them in the database (default `MARKET_DB_PATH`, else `data/market.db`), so `bun start` shows a browsable local market. Needs the signing key (`MARKET_SIGNING_KEY_FILE`). Re-running skips versions already present. `--out <dir>` writes signed manifest files instead.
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
