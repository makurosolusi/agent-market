# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
