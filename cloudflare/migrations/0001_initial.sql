CREATE TABLE IF NOT EXISTS gestistock_state_chunks (
  state_key TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (state_key, chunk_index)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS gestistock_backups (
  file TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS gestistock_backups_created_at
  ON gestistock_backups (created_at DESC, file DESC);

CREATE TABLE IF NOT EXISTS gestistock_backup_chunks (
  file TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (file, chunk_index),
  FOREIGN KEY (file) REFERENCES gestistock_backups (file) ON DELETE CASCADE
) WITHOUT ROWID;
