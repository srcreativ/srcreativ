CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS push_tokens_tenant_updated_idx
  ON push_tokens(tenant_id, updated_at DESC);
