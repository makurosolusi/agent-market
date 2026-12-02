# agent-market: market landscape and recommendations (Dec 2026)

Status legend: [V] verified on a primary page I fetched; [S] secondary source only (blog/aggregator); [U] could not verify. Researched 2026-12-02.

## 1. Landscape

| System | Package / metadata | Discovery, install, versions | Ratings / stats / moderation |
|---|---|---|---|
| **Claude Code plugin marketplaces** [V] | A git repo (or URL/file) with `.claude-plugin/marketplace.json`: required `name`, `owner`, `plugins[]`; entry fields `name`, `source`, `description`, `version`, `category`, `tags`, `strict`, `dependencies`, `engines`, `displayName`, free-form `metadata`. Plugin = `plugin.json` + `agents/`, `skills/`, `commands/`, `hooks/`, `.mcp.json`. | `claude plugin marketplace add owner/repo`, then `claude plugin install name@marketplace`. Sources: relative path, `github`, `git-subdir`, `url`, `npm`, `archive` (with `sha256`), `command`. Git sources can pin `ref` + 40-char `sha`. Auto-update is off by default for third-party marketplaces; `claude plugin tag` makes `{name}--v{version}` tags. Admins restrict with `strictKnownMarketplaces`/`blockedMarketplaces`. | No ratings, downloads or comments in the format. Names impersonating official marketplaces are rejected. Source: https://code.claude.com/docs/en/plugins/marketplace-reference.md , https://code.claude.com/docs/en/plugins/publish.md |
| **Anthropic directory** [V] | Plugins/connectors listed at claude.ai/directory; submit via developer portal (paid claude.ai plan). `claude-plugins-official` takes no portal submissions. | Reaches claude.ai, Cowork and Claude Code (as `name@synced`). Each version goes through "prepare for review" (details on claude.com; not read). | Review exists; ratings/install counts: [U]. https://code.claude.com/docs/en/plugins/publish.md |
| **Subagent file format** [V] | Markdown + YAML frontmatter. Only `name` (<=256 chars, no `:`) and `description` required. Optional: `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `effort`, `isolation`, `color`, others. Unknown fields are silently ignored. Locations: managed > `--agents` > `.claude/agents/` > `~/.claude/agents/` > plugin `agents/`. **Plugin agents ignore `hooks`, `mcpServers`, `permissionMode`.** | https://code.claude.com/docs/en/sub-agents | n/a |
| **VoltAgent/awesome-claude-code-subagents** [V] | 10 categories, 161+ agents (README also says 100+), frontmatter `name`, `description`, `tools`, `model`; MIT; ~26.9k stars. | Also a plugin marketplace per category, `install-agents.sh`, manual copy. README says agents are not audited. | Stars only. https://github.com/VoltAgent/awesome-claude-code-subagents |
| **wshobson/agents** [V] | 93 plugins (199 agents, 185 skills, 103 commands); MIT; ~43k stars. | `/plugin marketplace add wshobson/agents`, `/plugin install x@claude-code-workflows`. | Stars only. https://github.com/wshobson/agents |
| **Agent Skills standard** [V] | `SKILL.md` folder; frontmatter `name` (<=64, kebab), `description` (<=1024), optional `license`, `compatibility`, `metadata` (string map), `allowed-tools` (experimental). Progressive disclosure; `skills-ref validate`. | https://agentskills.io/specification . Adoption (27 to 70+ tools) and Dec 2025 launch / Oct 2026 Linux Foundation move: [S] conflicting figures: https://www.aiagentslab.com/blog/agent-skills-open-standard | Validator checks well-formedness, not safety [S]. |
| **MCP Registry** [S] | `server.json` (name, version, description, `packages`/`remotes`); namespaces proven via GitHub login (`io.github.*`) or DNS TXT / `.well-known`. | `mcp-publisher publish`. Registry is a metadata index, not a host. | Several guides say no human review. Primary page not fetched. e.g. https://apitracker.io/guides/official-mcp-registry-publishing |
| **A2A Agent Cards** [S] | JSON card at well-known URL (skills, capabilities, auth). v1.0 (Mar 2026) allows JWS-signed cards. | No canonical registry as of mid-2026; AWS Agent Registry GA claimed Aug 2026. Only ~8% of sampled cards signed. https://cacm.acm.org/blogcacm/patterns-endure-a2a-needs-an-agent-registry-before-it-needs-more-agents , https://huggingface.co/datasets/csoai/a2a-card-census | A2A is runtime agent-to-agent, not a local-file install format. |
| **GPT Store** [S/U] | Config inside ChatGPT, not a portable file. | Browse in-product. Revenue program details unverified; "apps renamed to plugins July 2026" claim is [U]. https://www.digitalapplied.com/blog/gpt-store-custom-gpts-business-guide-2026 | Ratings/conversation counts exist (well known), moderation policy [U]. |
| **Others** [S] | Google folded Agentspace into Gemini Enterprise; Salesforce AgentExchange (Apr 2026); AWS Marketplace agents category; Microsoft Marketplace/Copilot agent hub. CrewAI, LangChain Hub, Hugging Face agent listings: [U] no usable source found. https://presenc.ai/research/ai-agent-marketplaces-landscape-2026 | Enterprise, commerce-oriented; not relevant to a local file installer. | n/a |

**Takeaways.** (1) Nobody ships a Claude Code-native catalogue with ratings, download counts and comments: git-based marketplaces are the norm and carry no social layer. That is agent-market's gap. (2) The Claude Code plugin marketplace is also a ready-made install channel, so agent-market can emit a marketplace.json too. (3) Trust is weak everywhere: VoltAgent disclaims audits, MCP Registry reviews only namespaces, signing is rare.

## 2. Recommended package format

**Canonical unit = one agent `.md` file, byte-identical to what Claude Code loads, plus a sidecar manifest.** Do not invent a new agent syntax.

```
<slug>/
  agent.md          # Claude Code subagent file (frontmatter + prompt). Only fields Claude Code knows.
  market.json       # market metadata (below). Never read by Claude Code.
  icon.svg|png      # optional
  CHANGELOG.md      # optional
```

Why a sidecar: Claude Code silently ignores unknown frontmatter [V], so extra fields would not break it, but keeping them out of `agent.md` keeps the file hashable and diff-able as "exactly what runs", and avoids drift against future Claude Code fields.

`market.json` (v1 fields): `schema`, `id` (`author/slug`, lowercase kebab, <=64, mirrors Agent Skills naming [V]), `version` (semver), `title`, `summary`, `author` (handle + url), `license` (SPDX), `category`/`division`, `type` (`manager` | `worker`, matches claude-manager roles), `persona` (short tagline), `tags`, `icon`, `requires`: `{ tools[], mcpServers[], models[], claudeCode: ">=x" }` (reuse `engines` idea from marketplace.json [V]), `permissions` (declared, see section 3), `changelog`, `homepage`/`repository`, `sha256` of `agent.md` (computed by the market, not trusted from author).

Rules: `tools` is mandatory in v1 (never "inherit all"); forbid `hooks`, `mcpServers` inline, `permissionMode: bypassPermissions` and `bypassPermissions`-style fields in market agents (plugin agents already ignore them [V]). Agent type "skill bundle" (SKILL.md folder) is a v2 type; keep `market.json.kind` so it can be added.

Interop: the market can also serve a generated `/.claude-plugin/marketplace.json` (one plugin per agent, `archive` source with `sha256` [V]) so non-claude-manager users can run `claude plugin marketplace add <url>`. Caveat: `url`-type marketplace sources cannot use relative paths, so entries must be `archive`/`github` objects [V]. Cheap, optional, v2.

## 3. Trust and safety (must-have)

Threat evidence: an agent's risk is mostly in its **prompt text**, not code. A Snyk study reported prompt injection in 36% of skills and 76 confirmed malicious payloads, mostly instructions in SKILL.md [S]; ~1,200 malicious ClawHub skills (counts vary, 341 in another analysis) [S]; arXiv work argues standard prompt-injection defences fit skills poorly [S]. Sources: https://arxiv.org/pdf/2607.13987 , https://labs.cloudsecurityalliance.org/research/csa-research-note-skill-md-agent-context-poisoning-20260506/ . Primary Snyk/Koi reports not read: treat numbers as indicative.

Recommended defaults:
1. **Declared capability, enforced locally.** The install screen shows `tools`, MCP servers and permission needs. claude-manager refuses to install if the `agent.md` frontmatter `tools` differs from `market.json.requires.tools`. Flag high-risk tools (`Bash`, `Write`, `Edit`, `WebFetch`, any MCP) in red; read-only agents get a "low-risk" badge.
2. **Immutable, hash-pinned versions.** Every published version is immutable (no overwrite; yank instead). Catalogue returns `sha256` of `agent.md`; client verifies before writing, and records installed hash. Updates are never silent: show a diff, require confirm if tools/permissions grew. Mirrors the pinning Claude Code itself offers (`sha`, `sha256`) [V].
3. **Provenance.** v1: market signs each version with its own Ed25519 key (key published in the catalogue root, client pins it on first add, like TOFU); this stops a compromised CDN/mirror. v2: author-side Sigstore keyless signature or link to a GitHub release with attestation. Sigstore/npm/PyPI attestations are real but default clients do not verify them [S]; identity-based trust still depends on protecting the build [S]. https://nesbitt.io/2026/10/30/signing-and-attestations-across-package-registries.html
4. **Automated pre-publish scan.** Static rules on the prompt: exfiltration phrases, "do not tell the user", hidden Unicode/bidi/zero-width, base64 blobs, URLs to non-allowlisted hosts, instructions to disable permissions or read `~/.ssh`/`.env`, and "ignore previous instructions" patterns. Plus an optional LLM judge pass (its verdict is advisory; adversarial evasion papers exist [S], so do not market it as "safe"). Fail -> blocked; warn -> manual queue.
5. **Moderation.** v1: new authors' first N publishes enter a review queue; "Report" button on every agent; admin can yank a version and the catalogue exposes a `revoked[]` list that clients check on every refresh and use to auto-disable. Verified-author badge (GitHub OAuth) is a trust signal, not a safety guarantee.
6. **Licence.** Required SPDX field; reject "none". Display it on install.
7. **Privacy of "who downloaded".** Default: public **count only**. Public named list only for users who opt in (default off). Store downloads as `(agent_id, version, user_id nullable, day)`; keep per-user rows only for the user's own "my hired agents" and for the author as aggregate. Counting anonymous installs: count unique install IDs per day, rate-limited, no IP stored (hash+salt, expire in 30 days). Ratings/comments show the author handle the user chose.
8. **Warning copy.** Always state: "Agents run with your tools. Review before hiring." No guarantee language.

## 4. AI-assisted builder and quality

Patterns that exist today: Claude Code ships `/agents` generation of agent files [U: not re-verified this session] and `claude plugin validate`, `claude plugin eval` [V]; Agent Skills ships `skills-ref validate` [V]. Recommended for agent-market:
- **Builder flow:** author gives a goal; the market calls the Claude API (server-side key, per-user rate limit) to draft `name`, `description` (written as "when to delegate" per Claude Code semantics [V]), prompt, minimal `tools`, `type`, tags. Author edits, then sees live lint results.
- **Lint at publish (hard gate):** frontmatter parses; name rules; description 1-1024 chars with a "use when" cue; tools explicit and justified; prompt <= N tokens; no secrets (scan for keys); no bidi/zero-width chars; license set; icon valid; the section-3 scanner.
- **Quality score (soft):** description specificity, prompt has role/steps/output format/constraints, tool minimality (an agent asking for `Bash` but whose prompt never needs it gets a hint). 
- **Smoke eval (v2):** run 2-3 author-provided sample tasks in a sandbox with a cheap model and show transcripts; do not gate on it.
- **Icons:** v1 = curated icon set (e.g. lucide ids) + colour, plus optional upload as PNG/WebP up to 256x256 / 100 KB, re-encoded server-side (strips metadata). AI-generated icons: offer later, stored as raster. **SVG upload: off in v1** (rasterise instead). If enabled later: sanitise server-side (DOMPurify SVG profile or equivalent; remove script/foreignObject/handlers/external hrefs), serve with `Content-Security-Policy: default-src 'none'`, `nosniff`, from a cookieless asset origin, via `<img>` only [S]. https://www.svggenie.com/blog/svg-upload-security-checklist

## 5. Protocol: claude-manager <-> market

Design it as a small static-friendly JSON API so one market URL is just a base URL, and anyone can self-host or mirror (a git repo + static files also works, matching how Claude Code marketplaces are plain files [V]).

```
GET  /.well-known/agent-market.json   -> { apiVersion, name, signingKey, endpoints, revokedUrl, minClientVersion }
GET  /v1/agents?q=&category=&type=&tag=&sort=downloads|updated|rating&cursor=&limit=
GET  /v1/agents/{author}/{slug}                    -> detail: metadata, versions[], rating, counts, requires, permissions
GET  /v1/agents/{author}/{slug}/versions/{v}       -> manifest {sha256, size, url, signature, tools, createdAt}
GET  /v1/agents/{author}/{slug}/versions/{v}/file  -> agent.md bytes (immutable, cacheable, ETag)
GET  /v1/index?since=<etag>                        -> delta of changed/revoked agents (for update checks)
POST /v1/agents/{id}/events  {type:"install"|"uninstall", version, installId}  (opt-in telemetry, counts only)
POST /v1/agents/{id}/reviews, /reports  (authenticated)
```

Client behaviour (claude-manager side):
- **Add market:** `claude-manager market add <url>`; fetch well-known, show name/key fingerprint, store in config. Multiple markets allowed; ids are namespaced `market-host/author/slug`; on name clash with an existing `~/.claude/agents/*.md` refuse unless the file is already managed (identity comes from `name` in Claude Code, so names must be unique [V]).
- **Hire:** fetch version manifest -> download file -> verify sha256 + signature -> show tools/permission diff -> write `~/.claude/agents/<name>.md` (or project `.claude/agents/`) -> record `{market, id, version, sha256, path}` in a local lockfile. Claude Code reloads agent files automatically [V], so no restart.
- **Fire:** delete only files whose current hash equals the lockfile hash; if the user edited it, ask and keep a backup. Remove lockfile entry.
- **Update:** periodic `index?since=` (ETag) check + on dashboard open; notify, never auto-apply unless user opts in per agent; revoked -> disable immediately and warn.
- **Offline:** cache catalogue JSON and downloaded files (content-addressed by sha256); search/browse works from cache with a "stale" banner; hire works for cached versions.
- **Anti-poisoning:** reject any response over size limit; only write inside agents dir; reject names with `/`, `..`, `:`.

## 6. Stack fit (Bun / TypeScript / React / Tailwind / bun test)

Per owner decision: same stack as claude-manager.
- **Server:** `Bun.serve()` routes for the JSON API above and HTML imports for the React + Tailwind UI [per project CLAUDE.md]. The static-friendly design means a read-only market can also be generated as files.
- **Database: bun:sqlite for v1** (one VPS/container with a persistent volume, WAL mode, FTS5 for search). Move to `Bun.sql` Postgres only when you need >1 app instance, managed backups, or heavy concurrent writes (downloads counters, comments). Keep a thin repository layer so the switch is local. Hosting note: serverless/ephemeral hosts are a poor fit for SQLite; use a VM or a container with a volume plus Litestream-style backups [U: not researched].
- **Gaps the stack leaves:**
  - *Auth:* Bun has none built in. Use GitHub OAuth (devs have accounts; gives verified-author identity) with signed session cookies; a library such as Better Auth exists (skill available) but per global rule 10/20 verify version/API and justify before adding. API tokens for CLI publish.
  - *Files/icons:* store agent files in the DB (small text) and icons as files on disk or S3-compatible object storage via `Bun.s3`; image re-encoding needs a library (e.g. sharp) or `agent-media`-style tool; Bun has no built-in image resizer [U].
  - *Search:* SQLite FTS5 is enough to ~tens of thousands of agents; no vector search in v1.
  - *Signing:* Ed25519 via Web Crypto (built into Bun) works for the market key; Sigstore needs its own client library [U].
  - *Rate limiting, email, abuse tooling, background jobs (scan queue):* build small (in-process queue + table) or add a service later.
  - *AI builder:* needs the Anthropic API key server-side and cost caps.

## 7. v1 vs later, and risks

**v1 (ship this):** GitHub login; create/edit agent with AI draft; lint gate + static scanner; publish immutable versions; browse/search/detail (icon, purpose, tools, author, dates, download count); ratings + comments (text, report button); curated icon set + PNG upload; `/v1` API with well-known, list, detail, version, file, index delta, revoked list; market-signed Ed25519 + sha256; claude-manager `market add/list/hire/fire/update`, lockfile, offline cache; counts-only downloads; admin yank/ban.
**Later:** author Sigstore/provenance, named-downloader opt-in, SVG icons, AI-generated icons, smoke evals, skill/plugin bundle kind, generated Claude Code `marketplace.json` export, paid agents, orgs/private markets, Postgres, federation between markets.

**Risks:** (1) Malicious or injected prompts are the dominant risk and cannot be fully detected statically; mitigation is least-privilege tools, review queue, revocation, honest messaging. (2) Moderation load/legal (licence, impersonation of brands: Anthropic itself blocks names impersonating official marketplaces [V], copy that). (3) Cold start: seed with MIT agents (VoltAgent, wshobson) only with licence/attribution check. (4) Claude Code format drift (new frontmatter fields, e.g. `fable` model value, `effort` [V]): keep `agent.md` pass-through and lint tolerant. (5) A single signing key is a crown jewel: store off the web process, support rotation in well-known. (6) Anthropic could add native ratings to its directory; keep the differentiator in the claude-manager workflow. (7) Privacy/GDPR: minimise stored identifiers, provide delete-my-data.

**Open questions for owner:** free-only or paid agents? who may publish (open signup vs invite)? public hosted market only, or self-hostable markets as first class? Is `manager` type installable by default with extra warnings? Which jurisdictions/GDPR stance? Is a Claude Code `marketplace.json` export a v1 requirement?
