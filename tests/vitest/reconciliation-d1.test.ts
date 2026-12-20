import { expect, it } from "vitest";
import { createTestDatabase, migrateToV2, readMigration } from "../helpers/d1";
import { applyVersionedMigrationSql } from "../../db/migrate";
import { planReconciliation } from "../../lib/imports/reconcile";

it("real D1 enforces reconciliation snapshot assertions in the same write transaction", async () => {
  const { miniflare, database } = await createTestDatabase();
  try {
    await migrateToV2(database);
    for (const [name, version] of [["0003_operations_modules.sql", 3], ["0004_import_lineage.sql", 4], ["0005_workflow_data.sql", 5], ["0006_import_identities.sql", 6]] as const) await applyVersionedMigrationSql(database, await readMigration(name), version);
    const rows = [{ 平台: "公众号", 账号: "", 内容主题: "D1隔离供稿", 发布时间: "2026-10-18", 发布序号: "1", 收入金额: "10", 结算状态: "已结算", 复盘: "原文" }];
    const first = await planReconciliation(database, rows, "d1.csv");
    await database.batch(first.statements);
    await database.prepare("UPDATE finance_entries SET content_id=NULL").run();
    const stale = await planReconciliation(database, rows, "d1.csv");
    await database.prepare("UPDATE finance_entries SET amount_minor=2000,settled_amount_minor=2000").run();
    await expect(database.batch(stale.statements)).rejects.toThrow();
    expect(await database.prepare("SELECT content_id,amount_minor FROM finance_entries").first()).toEqual({ content_id: null, amount_minor: 2000 });
    expect(await database.prepare("SELECT COUNT(*) n FROM import_batches").first()).toEqual({ n: 1 });
  } finally { await miniflare.dispose(); }
}, 60000);
