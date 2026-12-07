/**
 * Append-only migrations, one entry per PRAGMA user_version. Never edit a shipped entry;
 * add a new one. Every statement is idempotent (IF NOT EXISTS) so a half-applied
 * entry can be re-run safely.
 *
 * Privacy (D12): no table stores an IP address or any raw install id. Dedupe uses
 * sha256 hashes only; a schema test asserts no column looks like an IP.
 */
/** A plain string runs in one transaction. `foreignKeysOff` entries run with PRAGMA foreign_keys = OFF (a parent-table rebuild) and are checked with foreign_key_check before commit. */
export type Migration = string | { sql: string; foreignKeysOff: true };

export const MIGRATIONS: Migration[] = [
  `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  -- seq is the global change counter behind /v1/index etags
  INSERT OR IGNORE INTO meta (key, value) VALUES ('seq', 0);

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    github_id INTEGER NOT NULL UNIQUE,
    handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','moderator','admin')),
    verified_at TEXT,
    banned_at TEXT,
    -- D12: names are opt-in, default private
    show_hires_public INTEGER NOT NULL DEFAULT 0 CHECK (show_hires_public IN (0,1)),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT '["publish"]',
    last_used_at TEXT,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id),
    slug TEXT NOT NULL,
    -- D11: free, worker agents only in v1
    type TEXT NOT NULL DEFAULT 'worker' CHECK (type = 'worker'),
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    category TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    icon_kind TEXT NOT NULL DEFAULT 'curated' CHECK (icon_kind IN ('curated','png')),
    icon_ref TEXT NOT NULL DEFAULT '',
    license TEXT NOT NULL,
    homepage TEXT,
    repository TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','listed','unlisted','removed')),
    latest_version TEXT,
    downloads_total INTEGER NOT NULL DEFAULT 0,
    rating_avg REAL NOT NULL DEFAULT 0,
    rating_count INTEGER NOT NULL DEFAULT 0,
    change_seq INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (author_id, slug)
  );
  CREATE INDEX IF NOT EXISTS agents_downloads_idx ON agents (status, downloads_total DESC, id DESC);
  CREATE INDEX IF NOT EXISTS agents_updated_idx ON agents (status, updated_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS agents_rating_idx ON agents (status, rating_avg DESC, id DESC);
  CREATE INDEX IF NOT EXISTS agents_category_idx ON agents (category);
  CREATE INDEX IF NOT EXISTS agents_seq_idx ON agents (change_seq);

  -- rowid = agents.id; maintained by agents.repository on every listing change
  CREATE VIRTUAL TABLE IF NOT EXISTS agents_fts USING fts5(title, summary, category, tags, handle, tokenize = 'unicode61');

  CREATE TABLE IF NOT EXISTS agent_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    version TEXT NOT NULL,
    body TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    tools TEXT NOT NULL,
    requires TEXT NOT NULL DEFAULT '{}',
    changelog TEXT,
    scan_result TEXT,
    lint_result TEXT,
    quality_score INTEGER,
    signature TEXT NOT NULL,
    key_id TEXT NOT NULL,
    yanked_at TEXT,
    yank_reason TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (agent_id, version)
  );
  -- Why triggers: a signed manifest pins sha256 + tools, so published content must never
  -- change. Only the yank fields may be updated; rows are never deleted.
  CREATE TRIGGER IF NOT EXISTS agent_versions_immutable BEFORE UPDATE ON agent_versions
  WHEN NEW.agent_id IS NOT OLD.agent_id OR NEW.version IS NOT OLD.version OR NEW.body IS NOT OLD.body
    OR NEW.sha256 IS NOT OLD.sha256 OR NEW.size IS NOT OLD.size OR NEW.tools IS NOT OLD.tools
    OR NEW.requires IS NOT OLD.requires OR NEW.changelog IS NOT OLD.changelog
    OR NEW.scan_result IS NOT OLD.scan_result OR NEW.lint_result IS NOT OLD.lint_result
    OR NEW.quality_score IS NOT OLD.quality_score OR NEW.signature IS NOT OLD.signature
    OR NEW.key_id IS NOT OLD.key_id OR NEW.created_at IS NOT OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'agent_versions are immutable (only yank fields may change)'); END;
  CREATE TRIGGER IF NOT EXISTS agent_versions_no_delete BEFORE DELETE ON agent_versions
  BEGIN SELECT RAISE(ABORT, 'agent_versions are immutable (yank instead of delete)'); END;

  CREATE TABLE IF NOT EXISTS downloads_daily (
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    version TEXT NOT NULL,
    day TEXT NOT NULL,
    installs INTEGER NOT NULL DEFAULT 0,
    fetches INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (agent_id, version, day)
  ) WITHOUT ROWID;

  -- dedupe only: install_hash = sha256(install id); rows pruned after 30 days; no IP
  CREATE TABLE IF NOT EXISTS download_seen (
    day TEXT NOT NULL,
    agent_id INTEGER NOT NULL,
    version TEXT NOT NULL,
    install_hash TEXT NOT NULL,
    PRIMARY KEY (day, agent_id, version, install_hash)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS hires (
    user_id INTEGER NOT NULL REFERENCES users(id),
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    version TEXT NOT NULL,
    first_at TEXT NOT NULL,
    last_at TEXT NOT NULL,
    PRIMARY KEY (user_id, agent_id)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
    version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    hidden_at TEXT,
    UNIQUE (agent_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    parent_id INTEGER REFERENCES comments(id),
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TEXT NOT NULL,
    edited_at TEXT,
    hidden_at TEXT
  );
  CREATE INDEX IF NOT EXISTS comments_agent_idx ON comments (agent_id, id DESC);

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_kind TEXT NOT NULL CHECK (target_kind IN ('agent','version','review','comment','user')),
    target_id INTEGER NOT NULL,
    reporter_id INTEGER NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL CHECK (reason IN ('malicious','prompt-injection','impersonation','license','spam','other')),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
    handled_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    UNIQUE (target_kind, target_id, reporter_id)
  );

  CREATE TABLE IF NOT EXISTS moderation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    action TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    target_id INTEGER NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    version_id INTEGER REFERENCES agent_versions(id),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    decided_by INTEGER REFERENCES users(id),
    decided_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS review_queue_status_idx ON review_queue (status, id);

  -- version NULL = every version of the agent (clients refuse all of it)
  CREATE TABLE IF NOT EXISTS revocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    version TEXT,
    reason TEXT NOT NULL,
    at TEXT NOT NULL,
    seq INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS builder_usage (
    user_id INTEGER NOT NULL REFERENCES users(id),
    day TEXT NOT NULL,
    drafts INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  ) WITHOUT ROWID;
  `,
  // 2: reviews/comments keep their text when an account is deleted (plan 5.2), so user_id becomes
  // nullable (NULL = "deleted user"). SQLite cannot drop NOT NULL in place: copy into a new table.
  // Idempotent: a half-applied run leaves *_new tables that are dropped first.
  `
  DROP TABLE IF EXISTS reviews_new;
  CREATE TABLE reviews_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    user_id INTEGER REFERENCES users(id),
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
    version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    hidden_at TEXT,
    UNIQUE (agent_id, user_id)
  );
  INSERT INTO reviews_new SELECT id, agent_id, user_id, rating, body, version, created_at, updated_at, hidden_at FROM reviews;
  DROP TABLE reviews;
  ALTER TABLE reviews_new RENAME TO reviews;

  DROP TABLE IF EXISTS comments_new;
  CREATE TABLE comments_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_id INTEGER NOT NULL REFERENCES agents(id),
    user_id INTEGER REFERENCES users(id),
    parent_id INTEGER REFERENCES comments_new(id),
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TEXT NOT NULL,
    edited_at TEXT,
    hidden_at TEXT
  );
  INSERT INTO comments_new SELECT id, agent_id, user_id, parent_id, body, created_at, edited_at, hidden_at FROM comments;
  DROP TABLE comments;
  ALTER TABLE comments_new RENAME TO comments;
  CREATE INDEX IF NOT EXISTS comments_agent_idx ON comments (agent_id, id DESC);
  `,
  `
  -- Runtime settings set by the first-run wizard and the admin Settings page (env vars still override).
  -- Holds secrets (AI key, GitHub secret, admin password hash): the server keeps the DB file at mode 0600.
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  -- Password hashes of local accounts (authors created by an admin while GitHub sign-in is off).
  -- A table, not a users column: SQLite has no ADD COLUMN IF NOT EXISTS, and entries must be re-runnable.
  CREATE TABLE IF NOT EXISTS local_passwords (user_id INTEGER PRIMARY KEY REFERENCES users(id), hash TEXT NOT NULL);
  `,
  // 5th entry: accounts and roles (plan accounts-roles section 7). Rebuilds `users` because SQLite cannot change a CHECK in place.
  // foreign keys are switched off by migrate() for this entry (users is the parent of most tables) and checked before commit.
  {
    foreignKeysOff: true,
    sql: `
  DROP TABLE IF EXISTS users_new;
  CREATE TABLE users_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- NULL for Google accounts; GitHub/local accounts keep theirs
    github_id INTEGER UNIQUE,
    google_sub TEXT UNIQUE,
    -- verified Google email, lower-case, private (never in public APIs)
    email TEXT,
    handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin','super_admin')),
    verified_at TEXT,
    banned_at TEXT,
    ban_reason TEXT,
    deactivated_at TEXT,
    -- set at the first published version: the handle is part of public author/slug ids and is frozen after that
    handle_locked_at TEXT,
    last_login_at TEXT,
    show_hires_public INTEGER NOT NULL DEFAULT 0 CHECK (show_hires_public IN (0,1)),
    created_at TEXT NOT NULL
  );
  -- Role renames: the old "admin" (wizard admin / first sign-in) becomes super_admin and the old "moderator" becomes admin.
  -- CASE reads the old value, so the two renames cannot chain into each other. This entry is atomic (one transaction with
  -- user_version) so it never runs twice; it is NOT safe to execute by hand on a migrated database.
  INSERT INTO users_new (id, github_id, handle, display_name, avatar_url, role, verified_at, banned_at, show_hires_public, created_at, handle_locked_at)
  SELECT id, github_id, handle, display_name, avatar_url,
         CASE role WHEN 'moderator' THEN 'admin' WHEN 'admin' THEN 'super_admin' ELSE 'user' END,
         verified_at, banned_at, show_hires_public, created_at,
         -- accounts that already published keep their handle frozen
         (SELECT min(v.created_at) FROM agents a JOIN agent_versions v ON v.agent_id = a.id WHERE a.author_id = users.id)
  FROM users;
  DROP TABLE users;
  ALTER TABLE users_new RENAME TO users;
  CREATE INDEX IF NOT EXISTS users_role_idx ON users (role, id);
  CREATE INDEX IF NOT EXISTS users_email_idx ON users (email);

  -- Team invites: applied at the invitee's first verified Google sign-in.
  CREATE TABLE IF NOT EXISTS role_invites (
    email TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin','super_admin')),
    invited_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS featured (
    agent_id INTEGER PRIMARY KEY REFERENCES agents(id),
    rank INTEGER NOT NULL,
    added_by INTEGER REFERENCES users(id),
    added_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS categories (
    slug TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    bot_icon TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    hidden_at TEXT
  );
  -- same list the web offered before the table existed (src/web/lib/categories.ts)
  INSERT OR IGNORE INTO categories (slug, label, sort) VALUES
    ('review', 'Review', 10), ('testing', 'Testing', 20), ('docs', 'Docs', 30),
    ('security', 'Security', 40), ('refactoring', 'Refactoring', 50), ('devops', 'DevOps', 60);
  `,
  },
  // Bot lifecycle: archive hides a listing but keeps installs working; delete is a soft delete (status 'removed' + a revocation)
  // that reserves the slug for 30 days. A side table, not agents columns: entries must be re-runnable and SQLite has no ADD COLUMN IF NOT EXISTS.
  `
  CREATE TABLE IF NOT EXISTS agent_lifecycle (
    agent_id INTEGER PRIMARY KEY REFERENCES agents(id),
    archived_at TEXT,
    deleted_at TEXT,
    -- status before the delete, so an admin restore does not turn an auto-unlisted bot back into a listed one
    deleted_from TEXT
  );
  `,
  // Build-assistant messages per user and day, kept apart from AI drafts (builder_usage.drafts) so each has its own daily cap.
  // A side table (re-runnable; SQLite has no ADD COLUMN IF NOT EXISTS). Tokens and cost still go to builder_usage.
  `
  CREATE TABLE IF NOT EXISTS assistant_usage (
    user_id INTEGER NOT NULL REFERENCES users(id),
    day TEXT NOT NULL,
    messages INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  ) WITHOUT ROWID;
  `,
  // The assistant's daily decline count and the moderation log's action filter read moderation_log by (action, target_id, created_at).
  `
  CREATE INDEX IF NOT EXISTS moderation_log_action ON moderation_log (action, target_id, created_at);
  `,
  // Division packs: a signed roster of agents pinned by version. Additive; the agent tables are untouched.
  // member_id is the signed "author/slug" (lower-case), resolved to the live agent on read so a yank or delete shows as "withdrawn".
  `
  CREATE TABLE IF NOT EXISTS packs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id),
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    category TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed','unlisted','removed')),
    latest_version TEXT,
    downloads_total INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (author_id, slug)
  );
  CREATE INDEX IF NOT EXISTS packs_downloads_idx ON packs (status, downloads_total DESC, id DESC);
  CREATE INDEX IF NOT EXISTS packs_updated_idx ON packs (status, updated_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS packs_category_idx ON packs (category);

  CREATE TABLE IF NOT EXISTS pack_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pack_id INTEGER NOT NULL REFERENCES packs(id),
    version TEXT NOT NULL,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    rules TEXT NOT NULL,
    changelog TEXT NOT NULL DEFAULT '',
    signature TEXT NOT NULL,
    key_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (pack_id, version)
  );
  CREATE TABLE IF NOT EXISTS pack_members (
    pack_version_id INTEGER NOT NULL REFERENCES pack_versions(id),
    position INTEGER NOT NULL,
    member_id TEXT NOT NULL,
    version TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    PRIMARY KEY (pack_version_id, member_id)
  ) WITHOUT ROWID;
  -- Why triggers: a pack signature pins name, rules and every member, so a published version never changes (unlike agent_versions there is no yank field).
  CREATE TRIGGER IF NOT EXISTS pack_versions_immutable BEFORE UPDATE ON pack_versions
  BEGIN SELECT RAISE(ABORT, 'pack_versions are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS pack_versions_no_delete BEFORE DELETE ON pack_versions
  BEGIN SELECT RAISE(ABORT, 'pack_versions are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS pack_members_immutable BEFORE UPDATE ON pack_members
  BEGIN SELECT RAISE(ABORT, 'pack_members are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS pack_members_no_delete BEFORE DELETE ON pack_members
  BEGIN SELECT RAISE(ABORT, 'pack_members are immutable'); END;

  -- dedupe only, like download_seen: install_hash = sha256(install id); pruned with it; no IP
  CREATE TABLE IF NOT EXISTS pack_download_seen (
    day TEXT NOT NULL,
    pack_id INTEGER NOT NULL,
    version TEXT NOT NULL,
    install_hash TEXT NOT NULL,
    PRIMARY KEY (day, pack_id, version, install_hash)
  ) WITHOUT ROWID;
  `,
  // A division version's full team (packaged, bundled and Claude Code seats). A new table, not a column on pack_versions, so
  // CREATE IF NOT EXISTS keeps the entry idempotent; versions published before it simply have no rows. listing_id is the lower-case "author/slug" of a packaged seat.
  `
  CREATE TABLE IF NOT EXISTS pack_roster (
    pack_version_id INTEGER NOT NULL REFERENCES pack_versions(id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('packaged','bundled','claude-code')),
    listing_id TEXT,
    version TEXT,
    role TEXT,
    PRIMARY KEY (pack_version_id, position)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS pack_roster_immutable BEFORE UPDATE ON pack_roster
  BEGIN SELECT RAISE(ABORT, 'pack_roster is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS pack_roster_no_delete BEFORE DELETE ON pack_roster
  BEGIN SELECT RAISE(ABORT, 'pack_roster is immutable'); END;
  `,
  // Agent Skill bundle files of a version (SKILL.md, scripts, references). A new table, not columns on agent_versions, so versions
  // published before it simply have no rows. Why triggers: the signed manifest pins every file's path, size and sha256, so they never change.
  `
  CREATE TABLE IF NOT EXISTS agent_version_files (
    version_id INTEGER NOT NULL REFERENCES agent_versions(id),
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('0644','0755')),
    body TEXT NOT NULL,
    PRIMARY KEY (version_id, path)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS agent_version_files_immutable BEFORE UPDATE ON agent_version_files
  BEGIN SELECT RAISE(ABORT, 'agent_version_files are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS agent_version_files_no_delete BEFORE DELETE ON agent_version_files
  BEGIN SELECT RAISE(ABORT, 'agent_version_files are immutable'); END;
  `,
];
