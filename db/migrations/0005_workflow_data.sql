CREATE TABLE IF NOT EXISTS content_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  content_id TEXT NOT NULL REFERENCES contents(id),
  captured_at TEXT NOT NULL,
  views INTEGER CHECK (views IS NULL OR views >= 0),
  likes INTEGER CHECK (likes IS NULL OR likes >= 0),
  comments INTEGER CHECK (comments IS NULL OR comments >= 0),
  saves INTEGER CHECK (saves IS NULL OR saves >= 0),
  shares INTEGER CHECK (shares IS NULL OR shares >= 0),
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL
);
-- matrix-compass-statement-breakpoint
CREATE INDEX IF NOT EXISTS content_snapshots_latest ON content_snapshots(content_id, captured_at DESC);
-- matrix-compass-statement-breakpoint
ALTER TABLE import_batches ADD COLUMN input_hash TEXT;
-- matrix-compass-statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS import_batch_replay_guard ON import_batches(target,input_hash) WHERE input_hash IS NOT NULL AND status IN ('preview','committed');
-- matrix-compass-statement-breakpoint
CREATE TABLE IF NOT EXISTS backup_records (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  checksum TEXT NOT NULL,
  payload TEXT NOT NULL
);
-- matrix-compass-statement-breakpoint
INSERT INTO matrix_compass_meta(id, schema_version, updated_at) VALUES (1, 5, '2026-10-26T00:00:00.000Z')
ON CONFLICT(id) DO UPDATE SET schema_version = MAX(matrix_compass_meta.schema_version, 5), updated_at = excluded.updated_at;
