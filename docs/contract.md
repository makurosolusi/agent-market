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
- `icon` is either `{ kind: "curated", name: <lucide icon id>, color: <one of ICON_COLORS> }` or `{ kind: "png", sha256 }` (served from `/assets/icons/<sha256>.png`).
- `requires.tools` is mandatory and non-empty, and must equal the `tools` line of the agent.md frontmatter. `requires.mcpServers` and `requires.models` are declarations; `requires.claudeCode` is a semver range.
- `sha256` is computed by the market; a value supplied by the author is ignored.

## Read API

All responses are JSON unless noted, carry an `ETag`, and need no auth.

| Request | Response type |
|---|---|
| `GET /.well-known/agent-market.json` | `WellKnown`: `apiVersion`, `name`, `url`, `signingKeys[]`, `minClientVersion`, `revokedUrl` |
| `GET /v1/agents?q=&category=&type=&tag=&sort=downloads\|updated\|rating&cursor=&limit=` | `AgentListResponse`: `items` (`AgentSummary[]`), `nextCursor` (null on the last page). `limit` defaults to 24, capped at 50 |
| `GET /v1/agents/{author}/{slug}` | `AgentDetail`: the summary plus `requires`, `versions[]` (newest first, at most 20), `versionsCursor`, optional `persona`, `homepage`, `repository` |
| `GET /v1/agents/{author}/{slug}/versions/{v}` | `SignedManifest` |
| `GET /v1/agents/{author}/{slug}/versions/{v}/file` | the agent.md bytes, `Cache-Control: public, max-age=31536000, immutable`; counts a download |
| `GET /v1/index?since=<etag>` | `IndexResponse`: `etag`, `changed[]` since `since` (everything without it), and the full `revoked[]` list |

Cursors are opaque strings. Errors use `ErrorResponse`: `{ "error": { "code": "snake_case", "message": "...", "field"?: "..." } }` with status 400, 401, 403, 404, 409, 413 or 429.

Reviews, comments, hirers, author profiles and the authenticated write API are market features not used by the client; they join this contract when a client needs them (additively).

## Signatures

Every version has a manifest (`VersionManifest`): `id`, `version`, `sha256` (hex sha256 of the agent.md bytes), `size` (bytes, at most 256 KiB), `tools` (frontmatter order), `createdAt` (ISO 8601 UTC), `keyId`.

**Canonical bytes** = UTF-8 of `JSON.stringify` of an object with exactly those seven keys in exactly that order, no whitespace (`canonicalManifestBytes`). Example:

```
{"id":"acme/demo","version":"1.0.0","sha256":"<64 hex>","size":71,"tools":["Read"],"createdAt":"2026-07-01T00:00:00Z","keyId":"test-2026-a"}
```

`signature` is the standard base64 of the 64-byte Ed25519 signature over those bytes, made with the market key named by `keyId` (Web Crypto `"Ed25519"`, built into Bun). The served manifest is the seven fields plus `signature`.

**Index signature.** `IndexResponse` also carries `signature` and `keyId`. Canonical bytes = UTF-8 `JSON.stringify` of `{etag, changed, revoked}` in that order, compact, with each `changed` item as `{id, latestVersion, updatedAt}` and each `revoked` item as `{id, version, reason, at}` (`canonicalIndexBytes`); `signature` and `keyId` are not covered. The market always serves both; parsers accept their absence so older copies still load, and a client that needs revocations must treat an unsigned or unverifiable index as failed (`verifyIndexSignature`). This stops a mirror or cache from hiding a revocation.

**Signing keys** are listed in the well-known document: `keyId`, `alg` ("Ed25519"), `publicKey` (base64 of the raw 32-byte key), `validFrom`. A rotated key also carries `rotatedFrom` (the previous `keyId`) and `rotationSig`: the previous key's signature over UTF-8 `JSON.stringify({keyId, alg, publicKey, validFrom})` of the new key (`canonicalRotationBytes`).

**Client verification order** (claude-manager):

1. Pin the market's key on add (trust on first use).
2. Fetch the manifest; parse it; pick the key by `keyId`. An unknown key is accepted only if the well-known lists it with a `rotationSig` that verifies against the pinned key (`verifyKeyRotation`).
3. `verifyManifestSignature`; refuse on false.
4. Download the file; `checkAgentFile` (size, then sha256); refuse on mismatch and write nothing.
5. Check the agent.md frontmatter `tools` equals the manifest `tools`.
6. Verify the index signature (same key selection as step 2), then refuse a version listed in `/v1/index` `revoked[]` (`version: null` revokes every version of the agent).

## Fixtures

`fixtures/` is generated by `bun run fixtures` (`scripts/fixtures.ts`) and is deterministic. Never hand-edit it; `test/contract.fixtures.test.ts` fails on drift.

- `keys.test-only.json`: two **test-only** keys derived from public seeds (`test-2026-b` is rotated from `test-2026-a`). Never trust them outside tests.
- `packages/<author>/<slug>/`: agent.md + market.json as an author would submit them.
- `api/`: one file per read endpoint, laid out like the URL paths. `routes.json` maps each request (`"GET /v1/index"`) to its file, so a fake market is a lookup table.
- `cases.json`: the expected client outcome per agent: three `ok` (one signed with the rotated key), one `sha256-mismatch` (served bytes changed after signing, same size), one `bad-signature`, one `revoked`; plus one `id: "index"` entry, `bad-index-signature` (`api/v1/index.tampered.json`: revocations emptied after signing).
