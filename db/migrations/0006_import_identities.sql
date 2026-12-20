CREATE TABLE IF NOT EXISTS imported_row_keys (
  id TEXT PRIMARY KEY NOT NULL,
  target TEXT NOT NULL CHECK (target IN ('accounts','contents','finance')),
  row_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  record_id TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES import_batches(id),
  created_at TEXT NOT NULL,
  UNIQUE(target, row_key)
);
-- matrix-compass-statement-breakpoint
CREATE INDEX IF NOT EXISTS imported_row_keys_batch ON imported_row_keys(batch_id);
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS imported_content_delete_guard
BEFORE UPDATE OF deleted_at ON contents
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL AND (
  EXISTS (SELECT 1 FROM finance_entries WHERE content_id=OLD.id AND deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM reviews WHERE content_id=OLD.id)
  OR EXISTS (SELECT 1 FROM content_snapshots WHERE content_id=OLD.id)
)
BEGIN
  SELECT RAISE(ABORT, '作品仍有关联收入、复盘或表现数据，请先处理引用。');
END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_content_insert_guard BEFORE INSERT ON contents
WHEN NEW.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL)
BEGIN SELECT RAISE(ABORT, '关联账号不存在或已归档。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_content_update_guard BEFORE UPDATE OF account_id,deleted_at ON contents
WHEN NEW.deleted_at IS NULL AND (
  NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM finance_entries WHERE content_id=NEW.id AND deleted_at IS NULL AND account_id<>NEW.account_id)
  OR EXISTS (SELECT 1 FROM reviews WHERE content_id=NEW.id AND account_id IS NOT NULL AND account_id<>NEW.account_id)
)
BEGIN SELECT RAISE(ABORT, '作品关联账号与存续引用不一致。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_finance_insert_guard BEFORE INSERT ON finance_entries
WHEN NEW.deleted_at IS NULL AND (
  NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL)
  OR (NEW.content_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contents WHERE id=NEW.content_id AND account_id=NEW.account_id AND deleted_at IS NULL))
)
BEGIN SELECT RAISE(ABORT, '关联账号或作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_finance_update_guard BEFORE UPDATE ON finance_entries
WHEN NEW.deleted_at IS NULL AND (
  NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL)
  OR (NEW.content_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contents WHERE id=NEW.content_id AND account_id=NEW.account_id AND deleted_at IS NULL))
)
BEGIN SELECT RAISE(ABORT, '关联账号或作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_review_insert_guard BEFORE INSERT ON reviews
WHEN (NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL))
  OR (NEW.content_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contents c JOIN accounts a ON a.id=c.account_id WHERE c.id=NEW.content_id AND c.deleted_at IS NULL AND a.deleted_at IS NULL AND (NEW.account_id IS NULL OR NEW.account_id=c.account_id)))
BEGIN SELECT RAISE(ABORT, '复盘关联账号或作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_review_update_guard BEFORE UPDATE ON reviews
WHEN (NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id=NEW.account_id AND deleted_at IS NULL))
  OR (NEW.content_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contents c JOIN accounts a ON a.id=c.account_id WHERE c.id=NEW.content_id AND c.deleted_at IS NULL AND a.deleted_at IS NULL AND (NEW.account_id IS NULL OR NEW.account_id=c.account_id)))
BEGIN SELECT RAISE(ABORT, '复盘关联账号或作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_snapshot_insert_guard BEFORE INSERT ON content_snapshots
WHEN NOT EXISTS (SELECT 1 FROM contents c JOIN accounts a ON a.id=c.account_id WHERE c.id=NEW.content_id AND c.deleted_at IS NULL AND a.deleted_at IS NULL)
BEGIN SELECT RAISE(ABORT, '表现数据关联作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_snapshot_update_guard BEFORE UPDATE ON content_snapshots
WHEN NOT EXISTS (SELECT 1 FROM contents c JOIN accounts a ON a.id=c.account_id WHERE c.id=NEW.content_id AND c.deleted_at IS NULL AND a.deleted_at IS NULL)
BEGIN SELECT RAISE(ABORT, '表现数据关联作品已不可用。'); END;
-- matrix-compass-statement-breakpoint
INSERT INTO matrix_compass_meta(id, schema_version, updated_at) VALUES (1, 6, '2026-10-26T00:00:00.000Z')
ON CONFLICT(id) DO UPDATE SET schema_version = MAX(matrix_compass_meta.schema_version, 6), updated_at = excluded.updated_at;
