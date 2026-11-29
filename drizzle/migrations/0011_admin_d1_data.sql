CREATE TABLE IF NOT EXISTS booking_notes_d1 (
  tenant_id TEXT NOT NULL,
  event_date TEXT NOT NULL,
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 80),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, event_date)
);

CREATE TABLE IF NOT EXISTS page_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  path TEXT NOT NULL,
  language TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS page_events_tenant_created_idx
  ON page_events(tenant_id, created_at DESC);
