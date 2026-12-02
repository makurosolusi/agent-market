/**
 * Append-only migrations, one entry per PRAGMA user_version. Never edit a shipped entry;
 * add a new one. Every statement is idempotent (IF NOT EXISTS) so a half-applied
 * entry can be re-run safely.
 *
 * Privacy (D12): no table stores an IP address or any raw install id. Dedupe uses
 * sha256 hashes only; a schema test asserts no column looks like an IP.
 */
export const MIGRATIONS: string[] = [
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
];
