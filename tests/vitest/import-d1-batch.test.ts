import { expect, it } from "vitest";
import { createTestDatabase, migrateToV2, readMigration } from "../helpers/d1";
import { applyVersionedMigrationSql } from "../../db/migrate";
import { commitImport, previewImport, rollbackImport } from "../../lib/imports/service";

it("writes a full-size import atomically through the real D1 batch interface", async () => {
  const { miniflare, database } = await createTestDatabase();
  try {
    await migrateToV2(database);
    for (const [file, version] of [["0003_operations_modules.sql", 3], ["0004_import_lineage.sql", 4]] as const) await applyVersionedMigrationSql(database, await readMigration(file), version);
    const preview = previewImport("platform,account,title,date\n" + Array.from({ length: 277 }, (_, index) => `wechat,隔离账号,内容${index},2026-10-26`).join("\n"), "contents");
    expect(await commitImport(database, preview)).toMatchObject({ successRows: 277 });
    expect(await database.prepare("SELECT COUNT(*) AS count FROM contents WHERE deleted_at IS NULL").first()).toEqual({ count: 277 });
  } finally { await miniflare.dispose(); }
}, 20000);

it("enforces schema6 ledger uniqueness and rollback reference guards through real D1", async () => {
  const { miniflare, database } = await createTestDatabase();
  try {
    await migrateToV2(database);
    for (const [file, version] of [["0003_operations_modules.sql", 3], ["0004_import_lineage.sql", 4], ["0005_workflow_data.sql", 5], ["0006_import_identities.sql", 6]] as const) await applyVersionedMigrationSql(database, await readMigration(file), version);
    const preview = previewImport("platform,account,title,date,external_id\nwechat,D1隔离,作品,2026-10-26,id1", "contents");
    const batch = await commitImport(database, preview, "file", null, "one");
    expect(await commitImport(database, preview, "file", null, "two")).toMatchObject({ successRows: 0, duplicateRows: 1 });
    const content = await database.prepare("SELECT id FROM contents").first<{ id: string }>();
    await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,created_at) VALUES('s',?,'now','now')").bind(content!.id).run();
    await expect(rollbackImport(database, batch.batchId)).rejects.toThrow(/引用|关联/);
    expect(await database.prepare("SELECT deleted_at FROM contents").first()).toEqual({ deleted_at: null });
    await database.prepare("DELETE FROM content_snapshots WHERE id='s'").run();
    await rollbackImport(database, batch.batchId);
    expect(await database.prepare("SELECT COUNT(*) AS count FROM imported_row_keys").first()).toEqual({ count: 0 });
  } finally { await miniflare.dispose(); }
}, 20000);
