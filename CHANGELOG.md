# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-07

### Added

- A bot version can now carry an Agent Skill: a `SKILL.md` plus scripts and reference files, signed together with the bot. Bots with scripts are marked as containing code, and a new or changed script always waits for a moderator's review before it is listed, even when review is off. Files are checked at publish time for leaked secrets, hidden characters and minified code, and can be read one by one at `/v1/agents/{author}/{slug}/versions/{version}/files/{path}`.
- Bot pages show the bundled files as a tree with a code viewer, a red "Contains code that runs on your machine" badge on pages and cards, and the claude-manager version needed to install them. Moderators can read every file of a queued version before approving it.

### Changed

- Installing a bot that carries files needs claude-manager 3.15.0 or newer. Older versions refuse it safely instead of installing the bot without its files. Bots without files work with every version as before.

## [0.2.6] - 2026-12-07

### Fixed

- Pages now carry their content in the HTML itself, not only after JavaScript runs: the home, market, bot, division and about pages include the heading, summary, key facts and real links. Link previews, AI search crawlers and other tools that don't run JavaScript can now read them.
- Addresses that don't exist (a made-up path, an unknown bot or division, a missing file such as `/llms.txt`) now return a real 404 instead of a blank 200 page. Signed-in areas such as Build and Profile still load as before.

## [0.2.5] - 2026-12-07

### Added

- Divisions can list their full team, including bots that are not packaged: ones that come with claude-manager and Claude Code's built-in agents. The division page shows every member ("Members (6)"), with "Included with claude-manager" or "Built into Claude Code" on the others, and the card and search counts include them.

### Changed

- Creating a new bot listing now has its own limit of 20 per hour, separate from the 20 per hour for publishing versions and packs, so a whole division can be published in one go.

## [0.2.4] - 2026-12-03

### Fixed

- The build assistant's replies are now shown formatted (bold, lists, code with a Copy button, links, headings, quotes and tables) instead of raw Markdown symbols, also while a reply is still arriving. Only http, https and mailto links are clickable, and nothing in a reply can run as HTML.

## [0.2.3] - 2026-12-03

### Fixed

- The build assistant no longer fails from the second message with "text content blocks must be non-empty". Every request to the AI is cleaned up before it is sent, empty parts are no longer saved, and a chat already saved in this state works again on the next message.
- The assistant now says what actually went wrong. A request the AI rejects offers "Start a new chat" (your bot draft is kept); a wrong key, model or billing problem says an admin needs to check the AI settings; only a provider that is down or busy offers Retry.
- Google sign-in no longer fails with `invalid_grant` when the sign-in page is opened twice (refresh, back button or a retried request). Each Google code is used once, a repeat in the same browser signs you in, and anything else shows a "Try again" page instead of an error.
- Sign-in pages are no longer cached or prefetched.

## [0.2.2] - 2026-12-03

### Fixed

- Saving admin settings works again behind a reverse proxy that does not send `X-Forwarded-Proto`. In 0.2.1 every save failed with "Your proxy doesn't send X-Forwarded-Proto"; that message now only appears for the one-click "Use this address" button, where it applies.

## [0.2.1] - 2026-12-03

### Fixed

- Signing in with Google or GitHub on a market served from its own domain (for example behind Cloudflare or another reverse proxy) no longer fails with "OAuth state mismatch". Sign-in now always starts on the market's Public URL, so the browser comes back to the same address it started from.
- A sign-in that expired or was started on another address now shows a plain page with a "Back to sign-in" link instead of raw JSON. The server log says why (no sign-in cookie, a different state, or another address).

### Added

- Settings warns a super admin when the Public URL differs from the address in the browser, with a one-click "Use this address" button.
- The README says which headers a reverse proxy must send (`X-Forwarded-Host` and `X-Forwarded-Proto`).

## [0.2.0] - 2026-12-03

Build bots by chatting with an assistant, publish whole divisions, and share good-looking links.

### Added

- **Build assistant** at `/build`: describe what you need and the assistant asks short questions with suggested replies, fills in a plain-language bot card as you talk, warns about risky abilities, explains check results in plain words with an "Ask assistant to fix" button, and can edit an existing bot by chat with a before-and-after review. Replies stream live; Stop, Regenerate and Undo work; the chat is saved on this device. It only builds and edits bots and politely declines anything else. Publishing stays one click of yours. The full editor is still at `/build/advanced`.
- **Divisions**: publish a whole team as one signed package (name, purpose, rules and up to 15 bots pinned to versions, yours or other people's public bots). Browse them at `/divisions`, see every member's tools and risk, and hire the whole division in claude-manager in one step. Manage members from the division page (add, remove, reorder, replace) and save to publish the next version. Bot pages show "Part of N divisions". Profile has "My bots" and "My divisions".
- **Reviews and comments**: signed-in users can rate a bot with 1–5 stars, write a review, and post and edit comments.
- **Developer console settings** for the assistant: messages per user per day (default 60), declines before a pause (default 5), and whether bots made inside a division chat need approval while review is on. Assistant declines are listed in Dev → Logs without message text.
- Admins can unlist, remove and relist any division with a reason; an author cannot relist a division an admin unlisted.
- **Search and share previews.** Every page now carries its own title, description, canonical link and Open Graph / Twitter tags in the HTML itself, so Google, WhatsApp, Telegram, X, Facebook, LinkedIn, Slack, Discord and iMessage show a proper preview. A shared bot page shows that bot's face, name, summary, author and rating on a 1200x630 card.
- Favicon set, Apple touch icon, web manifest, `robots.txt` and a paged `sitemap.xml`. Private areas (build, profile, admin, dev, setup, sign-in), search results and bots that are not public stay out of search. The "Public URL" setting now also drives these links.
- The browser tab title follows the page you are on.
- Division pages get their own share card and are listed in the sitemap.

### Changed

- The Market has two equal sections, Bots and Divisions, with the same search, categories and sort.
- A bot whose every version is withdrawn no longer shows in listings or search.

### Fixed

- Banning a user also unlists their divisions.
- Two publishes of the same new division at the same moment no longer fail with a server error.

## [0.1.0] - 2026-12-03

First release: an online store for Claude Code agents (bots) that claude-manager can hire from.

### Added

- **Market** at `/market`: browse, search, categories and sort; a page per bot with its purpose, tools and risk, versions, reviews, downloads and author. A landing page at `/`.
- **Build** at `/build`: two ways to make a bot, with AI (your own Anthropic-compatible proxy: base URL, key and model) or manually, with a live preview, a Monaco prompt editor with line numbers and Markdown, and lint and safety checks shown at the line they concern. Publishing lists the bot at once; edits publish a new version.
- **Bots you own** in `/profile`: status (draft, in review, published, archived), edit, archive and unarchive, delete with a typed confirmation (an admin can restore within 30 days), versions and yank, API tokens for publishing from the command line, and privacy settings.
- **Sign in with Google**. The first account that signs in from the setup wizard becomes super admin. Roles: user, admin, super admin.
- **Admin console** at `/admin`: settings, review queue, reports, moderation log, featured bots and categories.
- **Developer console** at `/dev` (super admin): users (search, filters, role changes, ban with a reason, deactivate, delete, bulk actions, audit trail), team and invites, logs, system and flags. Review before listing is off by default and can be turned on here.
- **Setup wizard** at `/setup`: no `.env` needed. Only the port, host and data folder can come from the environment.
- **Signed packages**: every version and the catalogue index are signed with Ed25519; claude-manager checks size, sha256 and signatures before it installs a bot.
- **30 bot faces** shared with claude-manager, at `/faces`.
- **Single-file binary**: `bun run build:binary` (this machine) and `bun run build:binary:all` (macOS, Linux and Windows, with SHA256SUMS).
