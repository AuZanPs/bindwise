-- Bindwise Cloud schema. Timestamps are Unix epoch milliseconds.

CREATE TABLE workspaces (
  id                    TEXT PRIMARY KEY,
  checkout_ref          TEXT UNIQUE,
  plan                  TEXT NOT NULL CHECK (plan IN ('team', 'business')),
  status                TEXT NOT NULL,
  customer_email        TEXT,
  dodo_subscription_id  TEXT UNIQUE,
  dodo_customer_id      TEXT,
  api_key_hash          TEXT UNIQUE,
  key_revealed_at       INTEGER,
  slack_webhook_enc     TEXT,
  discord_webhook_enc   TEXT,
  policy_json           TEXT,
  last_event_at         INTEGER,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);

CREATE TABLE checkouts (
  ref         TEXT PRIMARY KEY,
  plan        TEXT NOT NULL,
  email       TEXT NOT NULL,
  session_id  TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE webhook_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  received_at  INTEGER NOT NULL
);

CREATE TABLE monitored_workers (
  id                 TEXT PRIMARY KEY,
  workspace_id       TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  account_id         TEXT NOT NULL,
  script             TEXT NOT NULL,
  env                TEXT,
  config_source      TEXT NOT NULL,
  config_format      TEXT NOT NULL CHECK (config_format IN ('toml', 'json', 'jsonc')),
  config_commit      TEXT,
  config_updated_at  INTEGER NOT NULL,
  token_enc          TEXT NOT NULL,
  last_checked_at    INTEGER,
  last_status        TEXT,
  last_fingerprint   TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

CREATE INDEX monitored_workers_workspace ON monitored_workers (workspace_id);
CREATE INDEX monitored_workers_due ON monitored_workers (last_checked_at);

CREATE TABLE runs (
  id             TEXT PRIMARY KEY,
  worker_id      TEXT NOT NULL REFERENCES monitored_workers(id) ON DELETE CASCADE,
  workspace_id   TEXT NOT NULL,
  trigger        TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual', 'config')),
  status         TEXT NOT NULL CHECK (status IN ('ok', 'drift', 'error')),
  error_count    INTEGER NOT NULL DEFAULT 0,
  warning_count  INTEGER NOT NULL DEFAULT 0,
  info_count     INTEGER NOT NULL DEFAULT 0,
  items_json     TEXT NOT NULL DEFAULT '[]',
  fingerprint    TEXT NOT NULL,
  message        TEXT,
  alerted        INTEGER NOT NULL DEFAULT 0,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  started_at     INTEGER NOT NULL
);

CREATE INDEX runs_worker_started ON runs (worker_id, started_at DESC, id DESC);
CREATE INDEX runs_started ON runs (started_at);

CREATE TABLE rate_limits (
  bucket        TEXT NOT NULL,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
