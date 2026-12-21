CREATE TABLE discord_inbox (
  channel_id TEXT PRIMARY KEY,
  last_message TEXT NOT NULL,
  checked_at INTEGER,
  lease_until INTEGER NOT NULL DEFAULT 0
);
