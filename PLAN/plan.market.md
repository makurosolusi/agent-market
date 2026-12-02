# Plan: agent-market (the online agent store)

Status: plan, waiting on owner decisions D10–D12 in `claude-smart-model/PLAN/ecosystem.overview.md`. Input: `research/market.landscape.md`.
Client side: `claude-smart-model/PLAN/plan.market-client.md`. Same stack as claude-manager: Bun, TypeScript, `Bun.serve` routes + HTML imports, React + Tailwind, `bun:sqlite`, `bun test`.

## 1. What it is

A public catalogue of Claude Code subagents with a social layer. Authors draft agents with AI help, pass a lint and safety gate, and publish immutable, market-signed versions. Visitors browse full details (icon, purpose, tools, author, dates, downloads, rating, comments). claude-manager adds the market URL and hires agents through a small, cacheable `/v1` API. The market never runs agents.

## 2. Architecture

```
Caddy (TLS, HTTP/2) ──► one Bun process (Bun.serve)
                           ├─ routes: /            → React app (HTML import)
                           │          /v1/*, /.well-known/agent-market.json → JSON API
                           │          /auth/*      → GitHub OAuth
                           │          /assets/icons/<sha>.png → icon files (strict headers)
                           ├─ bun:sqlite (WAL, FTS5)  data/market.db
                           ├─ files: data/icons/<sha>.png
                           ├─ in-process job loop: scan queue, daily count rollup, IP-hash salt rotation
                           └─ signing key: file outside data/, 0600, loaded at boot
backups: `VACUUM INTO` snapshot every 6 h → S3-compatible bucket via Bun.s3 (+ icons dir sync)
```

One VPS or container with a persistent volume. Serverless/ephemeral hosts don't fit SQLite. Move to Postgres (`Bun.sql`) only when a second app instance is needed; repositories keep SQL in one layer so the switch is local.

## 3. Repo layout (mirrors claude-manager conventions, `[domain].[layer].ts`)

```
agent-market/
  CLAUDE.md  README.md  CHANGELOG.md  package.json  bunfig.toml  tsconfig.json
  src/
    server.ts                      # Bun.serve entry: routes table only
    app.config.ts                  # env → typed config (URLs, limits, keys paths)
    api/        agents.api.ts versions.api.ts index.api.ts wellknown.api.ts reviews.api.ts reports.api.ts
                publish.api.ts builder.api.ts me.api.ts admin.api.ts api.errors.ts api.params.ts
    auth/       github.oauth.ts session.cookie.ts api.token.ts auth.guard.ts
    db/         db.schema.ts (append-only migrations by user_version) *.repository.ts
    publish/    agent.parse.ts agent.lint.ts agent.scan.ts quality.score.ts publish.service.ts
    signing/    manifest.canonical.ts manifest.sign.ts key.store.ts
    builder/    builder.prompt.ts builder.service.ts builder.limits.ts
    icons/      icon.png.sanitize.ts icon.curated.ts
    jobs/       jobs.loop.ts counts.rollup.ts
    web/        index.html main.tsx app.routes.tsx pages/ components/ lib/ index.css
  test/         one file per module, fixtures/ (shared contract fixtures, also copied to claude-manager)
  PLAN/ research/
```

File limits from the owner's global rules apply (route 150, service 300, repository 250 lines).

## 4. Data model (bun:sqlite)

| Table | Columns (main) | Notes |
|---|---|---|
| `users` | id, github_id UNIQUE, handle, display_name, avatar_url, role (`user`/`moderator`/`admin`), verified_at, banned_at, show_hires_public (0), created_at | GitHub numeric id is the identity; handle refreshed on login |
| `api_tokens` | id, user_id, name, token_hash (sha256), scopes (`publish`,`read-private`), last_used_at, created_at, revoked_at | shown once on creation |
| `sessions` | id_hash, user_id, expires_at, created_at | cookie holds the random id; DB stores the hash |
| `agents` | id, author_id, slug, title, summary, category, tags (JSON), icon_kind (`curated`/`png`), icon_ref, license (SPDX), homepage, repository, status (`draft`/`review`/`listed`/`unlisted`/`removed`), latest_version, downloads_total, rating_avg, rating_count, created_at, updated_at; UNIQUE(author_id, slug) | denormalised counters updated by the rollup job |
| `agent_versions` | id, agent_id, version (semver), body (agent.md text), sha256, size, tools (JSON), requires (JSON), changelog, scan_result (JSON), lint_result (JSON), quality_score, signature, key_id, yanked_at, yank_reason, created_at; UNIQUE(agent_id, version) | immutable after insert except yank fields (trigger rejects other updates) |
| `downloads_daily` | agent_id, version, day, installs (unique install-id hashes), fetches; PK(agent_id, version, day) | public counts come from here |
| `download_seen` | day, agent_id, version, install_hash | dedupe; rows older than 30 days deleted |
| `hires` | user_id, agent_id, version, first_at, last_at; PK(user_id, agent_id) | only when the downloader is logged in (token); shown publicly only if `users.show_hires_public = 1` |
| `reviews` | id, agent_id, user_id, rating (1–5), body (≤ 2,000 chars), version, created_at, updated_at, hidden_at; UNIQUE(agent_id, user_id) | one per user per agent; "hired" badge when a `hires` row exists |
| `comments` | id, agent_id, user_id, parent_id, body (≤ 2,000), created_at, edited_at, hidden_at | one level of replies |
| `reports` | id, target_kind (`agent`/`version`/`review`/`comment`/`user`), target_id, reporter_id, reason (enum), note, status (`open`/`actioned`/`dismissed`), handled_by, created_at | |
| `moderation_log` | id, actor_id, action, target_kind, target_id, reason, created_at | append-only |
| `builder_usage` | user_id, day, drafts, input_tokens, output_tokens, usd | for cost caps |
| `agents_fts` | FTS5 over title, summary, tags, author handle | contentless, rebuilt on listing changes |

Migrations follow claude-manager's `db.schema.ts` pattern: an append-only array, one entry per `user_version`, never edit a shipped entry, WAL on open.

## 5. API

### 5.1 Public read (no auth, cacheable, `ETag` on everything)

```
GET /.well-known/agent-market.json → { apiVersion: 1, name, url, signingKeys: [{keyId, alg:"Ed25519", publicKey, validFrom, rotatedFrom?, rotationSig?}], minClientVersion, revokedUrl:"/v1/index" }
GET /v1/agents?q=&category=&type=&tag=&sort=downloads|updated|rating&cursor=&limit=   (limit ≤ 50, default 24)
GET /v1/agents/{author}/{slug}                       detail + versions[] (newest 20, cursor for more) + counts + rating
GET /v1/agents/{author}/{slug}/versions/{v}          signed manifest
GET /v1/agents/{author}/{slug}/versions/{v}/file     agent.md bytes, immutable, Cache-Control: public, max-age=31536000, immutable; counts a download
GET /v1/agents/{author}/{slug}/reviews?cursor=       paginated
GET /v1/agents/{author}/{slug}/comments?cursor=      paginated
GET /v1/agents/{author}/{slug}/hirers?cursor=        only users who opted in
GET /v1/index?since=<etag>                           { etag, changed:[{id, latestVersion, updatedAt}], revoked:[{id, version|null, reason, at}] }
GET /v1/authors/{handle}                             profile + their agents (paginated)
```

### 5.2 Authenticated (session cookie for the web; `Authorization: Bearer` API token for CLI)

```
POST   /v1/builder/draft              { goal, kind:"worker", hints? } → draft fields (rate-limited, cost-capped)
POST   /v1/publish/lint               { agentMd, meta } → lint + scan + quality results (no write)
POST   /v1/agents                     create listing (draft)
POST   /v1/agents/{author}/{slug}/versions   { agentMd, version, changelog } → lint/scan gate → listed or review
PATCH  /v1/agents/{author}/{slug}     listing metadata (title, summary, tags, icon, links)
POST   /v1/agents/{author}/{slug}/versions/{v}/yank   author or moderator
POST   /v1/icons                      PNG upload (multipart) → icon_ref
PUT    /v1/agents/{author}/{slug}/review     rating + body
POST   /v1/agents/{author}/{slug}/comments   body, parent_id?
POST   /v1/reports                    target + reason
POST   /v1/agents/{author}/{slug}/events     {type:"install"|"uninstall", version, installId} (client telemetry, optional)
GET/POST/DELETE /v1/me/tokens         API tokens
PATCH  /v1/me                         show_hires_public, display name
DELETE /v1/me                         delete account: reviews/comments anonymised to "deleted user", hires and tokens removed, agents unlisted (versions stay downloadable for installed users unless the author asks removal)
/admin API under /v1/admin/*          queue, reports, yank, hide, ban, role change (moderator/admin only)
```

Errors: `{ error: { code, message, field? } }`, 400/401/403/404/409/413/429.

### 5.3 Manifest and signature (shared contract)

Manifest JSON keys in this exact order, no whitespace (canonical bytes = `JSON.stringify` of an object built in this order): `id` ("author/slug"), `version`, `sha256` (hex of agent.md bytes), `size`, `tools` (array as in frontmatter), `createdAt`, `keyId`. `signature` = base64 Ed25519 over those bytes, added after. Built with Web Crypto in Bun; the private key never leaves `key.store.ts`. Rotation: a new key entry carries `rotatedFrom` and `rotationSig` (old key signs the new public key). Fixtures for good/bad/rotated cases live in `test/fixtures/contract/` and are copied into claude-manager.

## 6. Auth (recommendation)

**GitHub OAuth, hand-rolled, plus API tokens. No auth library in v1.** One provider is about 80 lines (authorize redirect with `state` cookie, code exchange via `fetch`, `/user` lookup); sessions are a random id in an `HttpOnly; Secure; SameSite=Lax` cookie with the hash in `sessions`; tokens are random, stored hashed. GitHub gives developers an account they already have and a verifiable identity for the "verified author" badge (account age and public repos shown, not a safety claim). Revisit Better Auth only if email login, passkeys or more providers become requirements (then verify its current version and justify the dependency). CSRF: SameSite cookie + `Origin` check on every state-changing request. Rate limits per user and per IP hash (in-process token bucket table).

## 7. AI-assisted builder

Flow: author types a goal ("reviews React components for accessibility") → `POST /v1/builder/draft` → the server calls the Claude API with a fixed system prompt and structured output (fields: `name`, `description` written as "use when…/not for…", `prompt` with role/steps/output format/limits, minimal `tools` with one-line justification each, `category`, `tags`, suggested curated icon) → the editor shows the draft, fully editable, with live lint on every change.

- Model and API key from env (`BUILDER_MODEL`, `ANTHROPIC_API_KEY`); check the current model id against the Claude API docs when implementing.
- Caps (`builder.limits.ts`, env-overridable): 10 drafts per user per day, 3 per minute, max 2,000 output tokens, global daily USD cap; when the cap is hit, the builder says so and the manual editor still works.
- The author's goal text is placed in a user turn and labelled as the author's description, never merged into the system prompt.
- Lint (hard gate, `agent.lint.ts`): frontmatter parses; `name` kebab ≤ 64, no `:`; `description` 20–1,024 chars; `tools` present and non-empty, only known tools or `mcp__*` names (MCP needs a justification field and lands in review); forbidden keys `hooks`, `mcpServers`, `permissionMode`; prompt ≤ 8,000 tokens (estimate); licence is SPDX and not "NONE"; icon valid; semver higher than the last version.
- Scan (`agent.scan.ts`): hidden Unicode (bidi, zero-width, tag chars), base64/hex blobs > 200 chars, URLs outside an allowlist, secrets patterns (key prefixes, high-entropy strings), and instruction patterns (exfiltration, "do not tell the user", disabling permissions, reading `~/.ssh`, `.env`, `~/.claude`, "ignore previous instructions"). Result: `pass`, `warn` (→ review queue) or `block` (→ refused with the matched rule and line).
- Quality score (soft, shown to the author and as a badge ≥ 80): description specificity, prompt sections present, tool minimality hints ("asks for Bash, prompt never runs a command").
- Not in v1: sandboxed smoke evals, LLM judge pass (both later, advisory only).

## 8. Icons

- **Curated:** a lucide icon id (`lucide-react` already in the stack) + one of 12 palette colours. Default for every agent.
- **Upload:** PNG only, ≤ 100 KB, square, 64–256 px. Sanitised by `icon.png.sanitize.ts`: verify signature and IHDR, keep only `IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND` chunks (drops text/EXIF metadata), check dimensions, re-checksum, store as `<sha256>.png`. No image library needed for this; if WebP or resizing becomes a requirement, add `sharp` then.
- Served from `/assets/icons/` with `Content-Type: image/png`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`, `Cross-Origin-Resource-Policy: cross-origin`, cookieless path.
- **No SVG upload in v1. No AI-generated icons in v1** (later, stored as PNG through the same sanitiser).

## 9. Trust, safety and moderation defaults

- Immutable versions; yank instead of delete; yanked versions appear in `/v1/index` `revoked`.
- Market-signed manifests (Ed25519); sha256 of every body; `tools` in the manifest must equal the frontmatter.
- Review queue: an author's first 3 versions, any `warn` scan, any MCP tool, any title/slug matching the reserved list (anthropic, claude, official, claude-manager, makuro…) → moderator approves before listing.
- Every agent/version/review/comment has a Report button (reasons: malicious, prompt injection, impersonation, licence, spam, other). 3 open reports from distinct accounts on a listed version → auto-unlist pending review (not revoked).
- Moderator actions: approve, unlist, yank (with reason → clients disable), hide review/comment, ban user (their listings unlisted). All logged in `moderation_log`.
- Licence required and shown; imports of third-party agents (e.g. MIT collections) must keep attribution in the description footer and be published under the importer's handle with `repository` set.
- Copy on every agent page and install screen: "Agents run with your tools. Review before hiring." No "safe"/"verified safe" wording anywhere.
- Comments and reviews render as plain text with line breaks (no HTML, no Markdown links in v1).

## 10. Downloader privacy (D12)

- Public: per-version and total install counts (unique install ids per day), last-30-days sparkline.
- Named hirers: only logged-in downloads (client sent a token) from users with `show_hires_public = 1` (default 0). Authors see the same public list, nothing more.
- No IPs stored. Rate limiting uses `sha256(ip + daily salt)` held in memory and the `download_seen` table for ≤ 30 days.
- Account deletion as in §5.2. A short privacy page states what is stored.

## 11. Web UI pages

Home (search, categories, trending, newest) · Browse (filters, sort, pagination) · Agent detail (icon, title, author with verified badge, summary, purpose, "use when", tools with plain-word risk, requires, licence, versions + changelog, created/updated, downloads + sparkline, rating, reviews, comments, hirers (opt-in), "Hire with claude-manager" box showing `claude-manager hire market:author/slug`, Report) · Author profile · Builder/editor (goal → draft → edit with live lint panel → publish) · My agents (drafts, review status, yank) · Settings (tokens, privacy toggle, delete account) · Moderation (queue, reports, log). Light/dark, 375 px, keyboard, empty/loading/error states.

## 12. Milestones (v1 = M0–M3)

| Milestone | Scope | Exit check |
|---|---|---|
| M0 contract | `market.json` fields, manifest canonical form, `/v1` shapes, fixtures; shared with claude-manager | both repos' contract tests green on the same fixtures |
| M1 read + sign | schema, repositories, read API, well-known, signing, index/revoked, admin CLI seed script (`bun scripts/seed.ts <dir>`) to import agents, minimal Browse + Detail pages, deploy | claude-manager client hires a seeded agent and verifies it |
| M2 accounts + publish | GitHub OAuth, tokens, editor without AI, lint + scan gate, review queue, yank, moderation pages | a new author publishes; first version lands in the queue; approve → listed |
| M3 social + builder | downloads counts, hirers opt-in, reviews/ratings, comments, reports, AI builder with caps, PNG icons | owner's end-to-end: draft with AI → publish → hire from claude-manager → review → count visible |
| Later | author Sigstore signatures, smoke evals, LLM judge, AI icons, SVG, division packs, `job` suggestions, marketplace.json export, paid agents, orgs/private markets, Postgres, federation | |

## 13. Tasks (parallel coders, file ownership)

Wave 1 (after M0): **A1** db + repositories (`src/db/*`), **A2** signing + manifest (`src/signing/*`, contract fixtures), **A3** auth (`src/auth/*`, `me.api.ts`).
Wave 2: **A4** read API (`agents.api.ts`, `versions.api.ts`, `index.api.ts`, `wellknown.api.ts`, `api.params.ts`, `api.errors.ts`, `server.ts`), **A5** publish pipeline (`src/publish/*`, `publish.api.ts`, `admin.api.ts`), **A6** web shell + Browse/Detail (`src/web/*` except builder and moderation pages).
Wave 3: **A7** social (`reviews.api.ts`, `reports.api.ts`, comments, `src/jobs/counts.rollup.ts`), **A8** builder (`src/builder/*`, `builder.api.ts`, builder page), **A9** icons (`src/icons/*`, upload route, icon picker component), **A10** moderation pages.
Wave 4: writer (README, CHANGELOG, privacy page copy), tester (QA below).

Key tests (real assertions, `bun test`, temp DB per test):
- versions are immutable: UPDATE on body throws; yank sets `revoked` in the next `/v1/index`;
- manifest canonical bytes match the fixture; signature verifies with the public key; one-byte change fails;
- lint: missing `tools` → block with field; `hooks` key → block; description 10 chars → block;
- scan: zero-width char → warn/block with line number; `~/.ssh` instruction → block;
- downloads: same install id twice a day → 1 install; no IP column exists in any table (schema test);
- hirers endpoint hides users with `show_hires_public = 0`;
- auth: state mismatch → 400; token hash stored, plaintext never; CSRF: POST without matching `Origin` → 403;
- builder: 11th draft in a day → 429; global USD cap reached → 429 with message; Claude API stubbed;
- PNG sanitiser strips a `tEXt` chunk, rejects 300 px and a JPEG renamed `.png`;
- pagination: every list endpoint caps `limit` at 50 and returns `cursor`.

QA (tester, isolated browser profile, local server): publish via builder with a stubbed model; queue approve; hire from a local claude-manager; review + comment + report; yank → client disables; delete account; light/dark, 375 px; close the browser afterwards.

## 14. Risks

| Risk | Mitigation |
|---|---|
| Malicious prompt text gets through | Least-privilege tools, scan + queue, reports, fast yank → client disable, honest copy |
| Signing key theft | Key file outside data dir, 0600, rotation via signed statement; consider a separate signer process before M3 traffic grows |
| Builder cost abuse | Per-user and global caps, login required, cached drafts not re-billed |
| Moderation load | Queue only for new authors/warn cases; auto-unlist on 3 reports; small moderator role |
| Impersonation (brand names) | Reserved names list, verified-author badge from GitHub only |
| SQLite single-node limits | WAL, backups every 6 h, Postgres path kept open by the repository layer |
| GDPR/privacy | No IPs, opt-in names, delete-my-data, privacy page |
| Anthropic ships native ratings | Differentiator stays the claude-manager hire/division/job workflow |
