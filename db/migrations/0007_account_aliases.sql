CREATE TABLE IF NOT EXISTS account_aliases (
  id TEXT PRIMARY KEY NOT NULL,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  UNIQUE(platform,name)
);
-- matrix-compass-statement-breakpoint
CREATE INDEX IF NOT EXISTS aliases_owner ON account_aliases(account_id);
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS remember_account_name AFTER UPDATE OF name,platform ON accounts
WHEN OLD.name<>NEW.name OR OLD.platform<>NEW.platform
BEGIN
  DELETE FROM account_aliases WHERE platform=NEW.platform AND name=NEW.name AND account_id=NEW.id;
  INSERT INTO account_aliases VALUES(lower(hex(randomblob(16))),OLD.platform,OLD.name,NEW.id);
END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS reserve_account_insert BEFORE INSERT ON accounts
WHEN NEW.deleted_at IS NULL AND EXISTS(SELECT 1 FROM account_aliases WHERE platform=NEW.platform AND name=NEW.name)
BEGIN
  SELECT RAISE(ABORT,'该名称是其他账号的历史名称，请先核对账号。');
END;
-- matrix-compass-statement-breakpoint
CREATE TRIGGER IF NOT EXISTS reserve_account_update BEFORE UPDATE OF name,platform ON accounts
WHEN EXISTS(SELECT 1 FROM account_aliases WHERE platform=NEW.platform AND name=NEW.name AND account_id<>NEW.id)
BEGIN
  SELECT RAISE(ABORT,'该名称是其他账号的历史名称，请先核对账号。');
END;
-- matrix-compass-statement-breakpoint
INSERT INTO matrix_compass_meta(id,schema_version,updated_at) VALUES(1,7,datetime('now'))
ON CONFLICT(id) DO UPDATE SET schema_version=MAX(schema_version,7),updated_at=excluded.updated_at;
