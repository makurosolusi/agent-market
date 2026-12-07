# agent-market contract v1

This is the wire contract between agent-market and its clients (claude-manager). The code in `src/contract/` is the source of truth: types in `contract.types.ts`, runtime parsers in `contract.validate.ts`, signing in `contract.signature.ts`. The folder has no dependencies beyond Bun and Web Crypto, so clients copy it verbatim.

## Versioning

- The read API lives under `/v1`. `.well-known/agent-market.json` carries `apiVersion: 1`.
- Inside v1, changes are **additive only**: new optional fields, new endpoints, new enum values only where a field is documented as open. Never rename, remove, retype or tighten an existing field.
- Clients parse into known fields and drop the rest, so additive changes never break them. The parsers in `contract.validate.ts` do exactly that.
- A breaking change means `/v2` and `apiVersion: 2`, served next to `/v1` until `minClientVersion` moves past every client that only speaks v1.
- `minClientVersion` in the well-known document lets the market refuse clients that are too old for a fix it depends on.

## Package format

An agent package is a folder:

```
<slug>/
  agent.md       the Claude Code subagent file, byte-identical to what Claude Code loads
  market.json    market metadata; never read by Claude Code
```

`market.json` fields (`MarketJson`): `schema` (1), `kind` ("agent"), `type` ("worker"; v1 lists worker agents only), `id` ("author/slug", lowercase kebab, author at most 39 chars, slug at most 64), `version` (semver), `title` (at most 80), `summary` (at most 280), `author` (`handle`, optional `url`), `license` (SPDX expression; "NONE" and "NOASSERTION" are refused), `category`, `tags` (at most 10), optional `persona`, `icon`, `requires`, optional `changelog`, `homepage`, `repository`, `sha256`.

- `id`'s author part must equal `author.handle`.
- `icon` is one of `{ kind: "bot", name: <one of BOT_ICON_IDS>, color: <one of ICON_COLORS> }` (a robot face from the bot kit, the same 30 faces claude-manager draws; added in /v1, the builder default), `{ kind: "curated", name: <lucide icon id>, color: <one of ICON_COLORS> }` (legacy, still served and rendered) or `{ kind: "png", sha256 }` (served from `/assets/icons/<sha256>.png`). Clients older than the `bot` kind reject agents that carry one; update the contract copy (claude-manager: `scripts/market-contract.sync.ts`).
- `requires.tools` is mandatory and non-empty, and must equal the `tools` line of the agent.md frontmatter. `requires.mcpServers` and `requires.models` are declarations; `requires.claudeCode` is a semver range.
- `sha256` is computed by the market; a value supplied by the author is ignored.

### Skill bundle (optional)

An agent may ship one Agent Skill next to `agent.md`. The signed manifest then carries `files` (`BundleFile`: `path`, `size`, `sha256`, `mode`). Rules live in `src/contract/contract.bundle.ts`:

- **Layout.** `SKILL.md` and `LICENSE*` at the top, everything else under `scripts/`, `references/` or `assets/`. No symlinks.
- **Paths.** Relative POSIX, segments `[A-Za-z0-9._-]+`, no leading dot, no trailing dot or space, no Windows reserved names (CON, PRN, AUX, NUL, COM1-9, LPT1-9, with or without an extension, any case). Depth at most 4, length at most 200, unique ignoring case.
- **Content.** UTF-8 text only, no NUL bytes. Extensions: .md .txt .json .yaml .yml .mjs .js .cjs .ts .py .sh .ps1 .css .html .svg. Mode `0644` or `0755`.
- **Caps.** At most 256 KiB per file, 32 files, 1 MiB in total (`MAX_BUNDLE_FILES`, `MAX_BUNDLE_BYTES`). `SKILL.md` is required.
- **SKILL.md lint (publish-time server rule, not part of the wire format).** `name` equals the agent name and the agent's `skills` lists it. Forbidden frontmatter keys: `allowed-tools`, `hooks`, `disable-model-invocation: true`, `context`, `agent`. Inline command blocks (`` !`cmd` ``) are refused.
- `AgentSummary.hasCode` says the latest version has script files that run on the user's machine. `files` (`BundleFile[]`) appears on `AgentDetail`, on each of its `versions[]` entries and on the `SignedManifest` (signed); list cards carry `hasCode` only.
- **Publish and lint.** `POST /v1/publish/lint` and `POST /v1/agents/{a}/{s}/versions` take `files: [{path, content, mode?}]` next to `agentMd` (`content` is the UTF-8 text, `mode` defaults to `0644`). Both answer `bundleWarnings` (non-blocking notes on the bundle) next to the usual `warnings`. A bundle with code is never listed at once: the publish answers `202` with `status: "review"`, `reasons` containing `contains-code`, and the stored `files` (`path`, `size`, `sha256`, `mode`); an admin then approves or rejects it in the review queue.
- **File route.** `GET /v1/agents/{author}/{slug}/versions/{v}/files/{path...}` serves one file as `text/plain; charset=utf-8` with `X-Content-Type-Options: nosniff` and `Cache-Control: public, max-age=31536000, immutable`. The path is only a database key (`..` or an encoded traversal is 404), a hidden (queued or rejected) version is 404, and it counts no download. Admins read hidden versions through the admin route below.

## Read API

All responses are JSON unless noted, carry an `ETag`, and need no auth.

| Request | Response type |
|---|---|
| `GET /.well-known/agent-market.json` | `WellKnown`: `apiVersion`, `name`, `url`, `signingKeys[]`, `minClientVersion`, `revokedUrl` |
| `GET /v1/agents?q=&category=&type=&tag=&sort=downloads\|updated\|rating&cursor=&limit=` | `AgentListResponse`: `items` (`AgentSummary[]`), `nextCursor` (null on the last page). `limit` defaults to 24, capped at 50 |
| `GET /v1/agents/{author}/{slug}` | `AgentDetail`: the summary plus `requires`, `versions[]` (newest first, at most 20), `versionsCursor`, optional `persona`, `homepage`, `repository` |
| `GET /v1/agents/{author}/{slug}/versions/{v}` | `SignedManifest` |
| `GET /v1/agents/{author}/{slug}/versions/{v}/file` | the agent.md bytes, `Cache-Control: public, max-age=31536000, immutable`; counts a download |
| `GET /v1/status` | `{ maintenance: boolean, message?: string }` (additive, never cached): `maintenance` is true while writes are paused; `message` is then a human-readable notice |
| `GET /v1/index?since=<etag>` | `IndexResponse`: `etag`, `changed[]` since `since` (everything without it), and the full `revoked[]` list |

Cursors are opaque strings. Errors use `ErrorResponse`: `{ "error": { "code": "snake_case", "message": "...", "field"?: "..." } }` with status 400, 401, 403, 404, 409, 410, 413 or 429 (410 only for archived or deleted bots; clients may treat it like 404).

Reviews, comments, hirers, author profiles and the authenticated write API are market features not used by the client; they join this contract when a client needs them (additively).

## Market API (web UI and author tooling)

Not used by claude-manager; documented so other clients can build on it. Writes need a session cookie (with a matching `Origin`) or a `Bearer` API token with scope `publish` (reads of own data and social writes accept any token). Errors use `ErrorResponse`; list endpoints take `cursor` and `limit` (max 50).

| Request | Notes |
|---|---|
| `GET /v1/agents/{a}/{s}/reviews`, `/comments`, `/hirers` | Paginated. Hirers lists only users who opted in (`show_hires_public`, off by default) |
| `GET /v1/authors/{handle}` | Profile and that author's listed agents |
| `PUT /v1/agents/{a}/{s}/review` `{rating 1-5, body?}` | One review per user; not on your own agent |
| `POST /v1/agents/{a}/{s}/comments` `{body, parentId?}` · `PATCH /v1/comments/{id}` `{body}` | One reply level; plain text only |
| `POST /v1/reports` `{kind: agent\|version\|review\|comment\|user, target, reason, note?}` | `target` is `author/slug`, `author/slug@version`, a review or comment id, or a handle. `reason`: malicious, prompt-injection, impersonation, license, spam, other. Three open reports from distinct accounts on a listed agent or version auto-unlist it |
| `POST /v1/builder/draft` `{goal, kind: "worker", hints?}` | `{draft, findings}`. 503 `builder_disabled` without `ANTHROPIC_API_KEY`; 429 `rate_limited` (3 per minute), `draft_limit` (per user per day) or `builder_budget` (global daily USD cap) |
| `POST /v1/icons` (PNG body or multipart field `file`) | Sanitised, stored by hash; answers `{sha256, iconKind: "png", iconRef, url}`. 64 to 256 px square, at most 100 KB |
| `GET /assets/icons/{sha256}.png` | Public, immutable, `nosniff`, no cookies |
| `POST /v1/agents` | Creates a listing. Optional `iconKind` + `iconRef`: `bot` with `"<bot-id>:<color>"` (BOT_ICON_IDS), `curated` with `"<lucide-id>:<color>"` (default `wrench:slate`) or `png` with the sha256 from `POST /v1/icons` |
| `PATCH /v1/agents/{a}/{s}` | Owner only. Any of `title`, `summary`, `category`, `tags`, `license`, `homepage`, `repository`, `iconKind` + `iconRef`. 204 on success |
| `POST /v1/agents/{a}/{s}/archive` · `/unarchive` | Owner or admin; 204, idempotent. An archived bot is hidden from `/v1/agents` lists and search, `/v1/featured` and the `changed` part of `/v1/index`; `GET /v1/agents/{a}/{s}` answers 410 `archived` (new hires refused) except to its owner or an admin, who get the detail with `archivedAt` (`Cache-Control: private, no-store`). **Archive is not revoke**: manifests and files keep being served and nothing is added to `revoked[]`, so existing installs keep working. Publishing a version to an archived bot is 409 `archived`. Each change writes a `moderation_log` row |
| `DELETE /v1/agents/{a}/{s}` `{confirm: "<slug>"}` | Owner or admin; 204, 400 `confirm_mismatch` when `confirm` is not the slug. Soft delete: detail, manifests and files answer 410 `deleted`, the bot leaves every list and `GET /v1/me/agents`, and `/v1/index` `revoked[]` gets `{id, version: null, reason: "deleted by author"}` (`"deleted by an admin"` for an admin) so clients tell the user it is gone. The slug stays reserved for 30 days (`POST /v1/agents` answers 409 `slug_reserved`); after that it is released. A `moderation_log` row is written |
| `GET /v1/categories` | Public. Browse categories in display order: `{items: [{slug, label, botIcon}]}` (`botIcon` is a bot id). Agents' `category` stays a free string |
| `GET /v1/featured` | Public. Admin-picked agents in order: `{items: AgentSummary[]}` (listed agents only, at most 24) |
| `GET /v1/me/agents` | Your own agents in every status except deleted, with `archivedAt` (null unless archived), `downloads`, `updatedAt`, `icon`, `rating` (`{average, count}`, average null when unrated), `hires` (how many accounts hired it) and their versions (`yanked`, `review`: `pending`, `approved`, `rejected` or null) |
| `GET /v1/me/agents/{a}/{s}` | Owner or admin (403 otherwise, 404 unknown, 410 `deleted`): `{agent, agentMd, review, status}` for the newest version, queued or in review included, which the public detail hides. Used by the editor; never counts as a download or hire |

Admin routes (role `admin` or `super_admin` from `GET /v1/me`; anyone else gets 403):

| Request | Notes |
|---|---|
| `GET /v1/admin/queue` · `POST /v1/admin/queue/{id}/approve` · `POST .../reject` `{reason}` | Review queue with scan findings |
| `GET /v1/admin/reports` · `POST /v1/admin/reports/{id}/resolve` `{outcome: "actioned"\|"dismissed"}` | Open reports with a readable `target` |
| `GET /v1/admin/moderation-log` | Append-only log, newest first |
| `POST /v1/comments/{id}/hide` · `/unhide` · `POST /v1/reviews/{id}/hide` · `/unhide` | Optional `reason` |
| `GET /v1/admin/categories` · `PUT /v1/admin/categories/{slug}` `{label, botIcon?, sort?, hidden?}` | All categories with `sort` and `hidden`; PUT creates or changes one (204) |
| `POST /v1/admin/agents/{a}/{s}/restore` | Undeletes a bot deleted in the last 30 days: previous status back, the `deleted by ...` revocation dropped (clients see it vanish from `revoked[]`). 409 `not_restorable` after the window or when not deleted |
| `GET /v1/admin/agents/{a}/{s}/versions/{v}/files` · `.../files/{path...}` | The review queue's code viewer: `{files: BundleFile[]}`, or one file as `text/plain; charset=utf-8`, `nosniff`, `Cache-Control: no-store`. Any version, queued and rejected included; same traversal-safe 404s as the public file route |
| `PUT /v1/admin/featured` `{ids: ["author/slug", ...]}` | Replaces the featured list in that order; an unknown or unlisted id is 404 and nothing changes |

Super admin routes (`super_admin` only; admins and users get 403). Every change writes a `moderation_log` row (settings by key name, never the value):

| Request | Notes |
|---|---|
| `GET /v1/dev/users?q=&role=&status=&sort=&page=&limit=` | Search handle, name or email; filter by `role` (`user`, `admin`, `super_admin`) and `status` (`active`, `banned`, `deactivated`); `sort` `-joined` (default), `joined`, `handle`, `-handle`, `-last`, `last`, `-bots`, `bots`; pages of `limit` (default 50, max 50). Answers `{items, total, facets: {role, status}, activeSuperAdmins}`; each item has `bots`. Facet counts apply the search and the other facet's filter |
| `GET /v1/dev/users/{id}` | `{user, sessions, bots: [{id, title, status}], activeSuperAdmins}` for the detail sheet |
| `POST /v1/dev/users/{id}/{action}` | `ban` `{reason}` (sessions and tokens revoked, agents unlisted, posts hidden), `unban`, `deactivate`, `reactivate`, `delete` (anonymised) with optional `{reason}`; `role` `{role}`; `signout`. 409 `last_super_admin` when it would remove the only active super admin |
| `GET /v1/dev/users/{id}/audit` | That user's `moderation_log` rows (with `actorHandle`), newest first, paginated |
| `GET /v1/dev/team` · `POST /v1/dev/team` `{email, role}` · `DELETE /v1/dev/team/{email}` | `{items: invites (with invitedByHandle), members: admins and super admins}`; add an `admin`/`super_admin` (`{how: "promoted"\|"invited"}`); withdraw an invite |
| `GET /v1/dev/flags` · `PUT /v1/dev/flags/{key}` `{on, note?}` | `MAINTENANCE`, `GITHUB_LOGIN`, `LOCAL_LOGIN` as `{key, on, fromEnv, isDefault}`; an env-pinned flag answers 409 `pinned_by_env`; `note` is stored in the audit row |
| `GET /v1/dev/system` · `POST /v1/dev/system/backup` · `POST /v1/dev/system/prune-sessions` | Version, Bun, uptime, DB size, migrations, backups (count and newest file), signing key ids, settings source per key (never values); `VACUUM INTO` backup; prune expired sessions |
| `GET /v1/dev/logs?after=&level=&kind=&q=` | In-memory ring of the last 2,000 console lines and 5xx request errors (method, path, user id); emails and secrets masked |

While `MAINTENANCE` is on, every API write except a super admin's answers 503 `maintenance`; reads, downloads and sign-in keep working.


## Signatures

Every version has a manifest (`VersionManifest`): `id`, `version`, `sha256` (hex sha256 of the agent.md bytes), `size` (bytes, at most 256 KiB), `tools` (frontmatter order), `createdAt` (ISO 8601 UTC), `keyId`.

**Canonical bytes** = UTF-8 of `JSON.stringify` of an object with exactly those seven keys in exactly that order, no whitespace (`canonicalManifestBytes`). Example:

```
{"id":"acme/demo","version":"1.0.0","sha256":"<64 hex>","size":71,"tools":["Read"],"createdAt":"2026-07-01T00:00:00Z","keyId":"test-2026-a"}
```

`signature` is the standard base64 of the 64-byte Ed25519 signature over those bytes, made with the market key named by `keyId` (Web Crypto `"Ed25519"`, built into Bun). The served manifest is the seven fields plus `signature`.

**Bundle files.** When `files` is non-empty it is appended as the eighth key: an array of `{path, size, sha256, mode}` objects sorted by path (code-unit order), compact, so the signature covers every file's hash and the set. When `files` is absent or empty the key is omitted and the bytes, and so old signatures, are unchanged. A client that predates `files` rebuilds the seven-key bytes, gets `bad-signature` and refuses: it fails closed and can never install an agent without its skill. Clients check each file with `checkBundleFile` (size, then sha256) before writing it.

**Index signature.** `IndexResponse` also carries `signature` and `keyId`. Canonical bytes = UTF-8 `JSON.stringify` of `{etag, changed, revoked}` in that order, compact, with each `changed` item as `{id, latestVersion, updatedAt}` and each `revoked` item as `{id, version, reason, at}` (`canonicalIndexBytes`); `signature` and `keyId` are not covered. The market always serves both; parsers accept their absence so older copies still load, and a client that needs revocations must treat an unsigned or unverifiable index as failed (`verifyIndexSignature`). This stops a mirror or cache from hiding a revocation.

**Signing keys** are listed in the well-known document: `keyId`, `alg` ("Ed25519"), `publicKey` (base64 of the raw 32-byte key), `validFrom`. A rotated key also carries `rotatedFrom` (the previous `keyId`) and `rotationSig`: the previous key's signature over UTF-8 `JSON.stringify({keyId, alg, publicKey, validFrom})` of the new key (`canonicalRotationBytes`).

**Client verification order** (claude-manager):

1. Pin the market's key on add (trust on first use).
2. Fetch the manifest; parse it; pick the key by `keyId`. An unknown key is accepted only if the well-known lists it with a `rotationSig` that verifies against the pinned key (`verifyKeyRotation`).
3. `verifyManifestSignature`; refuse on false.
4. Download the file; `checkAgentFile` (size, then sha256); refuse on mismatch and write nothing.
5. Check the agent.md frontmatter `tools` equals the manifest `tools`.
6. Verify the index signature (same key selection as step 2), then refuse a version listed in `/v1/index` `revoked[]` (`version: null` revokes every version of the agent).

## Packs

A division pack is a signed roster: a division (`name` up to 60 chars, `purpose` up to 200, `rules` up to 1000) plus 1 to 15 members, each `{id, version, sha256}` pinned to a published agent version (`src/contract/contract.pack.ts`). The `/v1/agents`, `/v1/index` and well-known endpoints are unchanged; an older market answers 404 on the pack endpoints.

| Endpoint | Purpose |
|---|---|
| `GET /v1/packs?q=&category=&sort=&cursor=&limit=` | `{items: PackSummary[], nextCursor}` |
| `GET /v1/packs/{author}/{slug}` | `PackDetail`: summary plus `rules`, `memberList` (each with `status` `ok`, `archived` or `withdrawn`) and `versions` |
| `GET /v1/packs/{author}/{slug}/versions/{version}` | The signed pack manifest (`SignedPackManifest`) |
| `POST /v1/packs` | Publish a pack (signed in by the market) |
| `PATCH /v1/packs/{author}/{slug}` | Author: `category`, `tags`, `status` (`listed`/`unlisted`/`removed`). Admin or super admin: `status` only, on any pack, logged in the moderation log; a status an admin set can be lifted only by an admin. 204 |
| `GET /v1/me/packs` | The signed-in user's packs |

**Roster** (optional, not signed): `POST /v1/packs` may carry `roster`, the division's full team in order, up to 50 entries `{name (1-64, letters/digits/space/._-), source: "packaged"|"bundled"|"claude-code", listingId?, version?, role? (<=200)}`. A `packaged` entry needs `listingId` (and its optional `version`) matching one of `members`, else 400 `roster_mismatch`. `bundled` means a claude-manager bundled agent (`version` = the claude-manager version that published it); `claude-code` a Claude Code built-in. It is stored per version and returned by `GET /v1/packs/{a}/{s}` and `.../versions/{v}` only when given; `members` in the list and detail then counts the roster (plus any member it leaves out).

**Canonical bytes** = UTF-8 of compact `JSON.stringify({kind:"pack", id, version, division:{name,purpose,rules}, members:[{id,version,sha256}], createdAt, keyId})`, keys in that order (`canonicalPackBytes`). The leading `"kind":"pack"` means an agent-manifest signature never verifies as a pack signature. `signature` is base64 Ed25519 as for manifests (`signPackManifest`, `verifyPackSignature`).

**Client order:** parse (`parseSignedPackManifest`: unique member ids, valid semver and sha256), pick the key by `keyId` as for manifests, `verifyPackSignature`, then verify every member's own manifest and file against the pinned `sha256` before writing anything. A withdrawn (yanked) member fails the whole hire; an archived one stays hireable.

Fixtures: `acme/review-team` (members `code-reviewer@1.0.0`, `test-writer@1.2.0`, signed with `test-2026-b`) and `evil/forged-pack` (bad signature). Their `cases.json` entries carry `kind: "pack"`; agent consumers skip them.

## Fixtures

`fixtures/` is generated by `bun run fixtures` (`scripts/fixtures.ts`) and is deterministic. Never hand-edit it; `test/contract.fixtures.test.ts` fails on drift.

- `keys.test-only.json`: two **test-only** keys derived from public seeds (`test-2026-b` is rotated from `test-2026-a`). Never trust them outside tests.
- `packages/<author>/<slug>/`: agent.md + market.json as an author would submit them.
- `api/`: one file per read endpoint, laid out like the URL paths. `routes.json` maps each request (`"GET /v1/index"`) to its file, so a fake market is a lookup table.
- `cases.json`: the expected client outcome per agent: three `ok` (one signed with the rotated key), one `sha256-mismatch` (served bytes changed after signing, same size), one `bad-signature`, one `revoked`; plus one `id: "index"` entry, `bad-index-signature` (`api/v1/index.tampered.json`: revocations emptied after signing).
