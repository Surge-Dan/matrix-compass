import { expect, it } from "vitest";
import { createSqliteDatabase } from "../helpers/sqlite";
import { commitImport, previewImport, rollbackImport } from "../../lib/imports/service";
import { createPortableBackup, previewPortableBackup, restorePortableBackup, type PortableBackup } from "../../lib/backup/portable";
import { sha256Hex } from "../../lib/backup/manifest";

const contents = (rows: string) => previewImport(`platform,account,title,date,external_id\n${rows}`, "contents");
const row = (title: string, id = "") => `wechat,测试,${title},2026-10-26,${id}`;
async function resign(backup: PortableBackup) {
  const { checksum: ignored, ...data } = backup;
  void ignored;
  backup.checksum = await sha256Hex(JSON.stringify(data));
  return backup;
}

it.each(["发布序号", "external_id", "作品链接"])("retains source identity from %s", (header) => {
  expect(previewImport(`platform,account,title,date,${header}\n${row("A", "stable")}`, "contents").valid[0]).toMatchObject({ sourceRowId: "stable" });
});

it("deduplicates reordered and extended contents while preserving fallback occurrences", async () => {
  const { database, dispose } = createSqliteDatabase();
  try {
    const first = await commitImport(database, contents([row("A"), row("A"), row("B")].join("\n")), "file", null, "one");
    expect(first).toMatchObject({ successRows: 3, duplicateRows: 0, conflictRows: 0 });
    expect(await commitImport(database, contents([row("B"), row("A"), row("C"), row("A")].join("\n")), "file", null, "two")).toMatchObject({ successRows: 1, duplicateRows: 3 });
    expect(await commitImport(database, contents([row("A"), row("B")].join("\n")), "file", null, "three")).toMatchObject({ successRows: 0, duplicateRows: 2 });
    await rollbackImport(database, first.batchId);
    expect(await commitImport(database, contents(row("A")), "file", null, "four")).toMatchObject({ successRows: 1 });
    expect(await database.prepare("SELECT COUNT(*) AS count FROM imported_row_keys").first()).toEqual({ count: 2 });
  } finally { dispose(); }
});

it("counts changed stable identities as conflicts, scoped to platform/account, without overwrites", async () => {
  const { database, dispose } = createSqliteDatabase();
  try {
    await commitImport(database, contents(row("A", "id1")), "file", null, "one");
    const result = await commitImport(database, contents([row("Changed", "id1"), row("A", "id1"), row("B", "id2"), row("Other", "id1").replace("测试", "其他")].join("\n")), "file", null, "two");
    expect(result).toMatchObject({ successRows: 2, duplicateRows: 1, conflictRows: 1 });
    expect(await database.prepare("SELECT duplicate_rows, conflict_rows FROM import_batches WHERE id=?").bind(result.batchId).first()).toEqual({ duplicate_rows: 1, conflict_rows: 1 });
    expect(await database.prepare("SELECT COUNT(*) AS count FROM contents WHERE title='Changed'").first()).toEqual({ count: 0 });
  } finally { dispose(); }
});

it("deduplicates finance overlap and rejects changed amounts under stable IDs", async () => {
  const { database, dispose } = createSqliteDatabase();
  const finance = (rows: string) => previewImport(`platform,account,amount,date,external_id\n${rows}`, "finance");
  try {
    await commitImport(database, finance("wechat,测试,10,2026-10-26,id1\nwechat,测试,20,2026-10-26,"), "file", null, "one");
    expect(await commitImport(database, finance("wechat,测试,20,2026-10-26,\nwechat,测试,11,2026-10-26,id1\nwechat,测试,30,2026-10-26,id3"), "file", null, "two")).toMatchObject({ successRows: 1, duplicateRows: 1, conflictRows: 1 });
    expect(await database.prepare("SELECT SUM(amount_minor) AS total FROM finance_entries WHERE deleted_at IS NULL").first()).toEqual({ total: 6000 });
  } finally { dispose(); }
});

it.each(["finance", "reviews", "snapshots"])("rejects rollback with surviving %s references atomically", async (kind) => {
  const { database, dispose } = createSqliteDatabase();
  try {
    const batch = await commitImport(database, contents(row("A", "id1")), "file", null, "one");
    const content = await database.prepare("SELECT id,account_id FROM contents").first<{ id: string; account_id: string }>();
    if (kind === "finance") await database.prepare("INSERT INTO finance_entries(id,account_id,content_id,direction,category,amount_minor,occurred_at,created_at,updated_at) VALUES('manual',?,?,'income','other',100,'2026-10-26','now','now')").bind(content!.account_id, content!.id).run();
    if (kind === "reviews") await database.prepare("INSERT INTO reviews(id,content_id,title,created_at,updated_at) VALUES('manual',?,'复盘','now','now')").bind(content!.id).run();
    if (kind === "snapshots") await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,created_at) VALUES('manual',?,'now','now')").bind(content!.id).run();
    await expect(rollbackImport(database, batch.batchId)).rejects.toThrow(/关联|引用/);
    expect(await database.prepare("SELECT deleted_at FROM contents").first()).toEqual({ deleted_at: null });
    expect(await database.prepare("SELECT status FROM import_batches WHERE id=?").bind(batch.batchId).first()).toEqual({ status: "committed" });
    expect(await database.prepare("SELECT COUNT(*) AS count FROM imported_row_keys").first()).toEqual({ count: 1 });
  } finally { dispose(); }
});

it("permits same-batch finance rollback and rolls ledger writes back on failure", async () => {
  const { database, dispose } = createSqliteDatabase();
  try {
    const batch = await commitImport(database, contents(row("A", "id1")), "file", null, "one");
    const content = await database.prepare("SELECT id,account_id FROM contents").first<{ id: string; account_id: string }>();
    await database.prepare("INSERT INTO finance_entries(id,account_id,content_id,direction,category,amount_minor,occurred_at,created_at,updated_at,import_batch_id) VALUES('same',?,?,'income','other',100,'2026-10-26','now','now',?)").bind(content!.account_id, content!.id, batch.batchId).run();
    await rollbackImport(database, batch.batchId);
    expect(await database.prepare("SELECT deleted_at FROM finance_entries").first()).toMatchObject({ deleted_at: expect.any(String) });
    await database.prepare("CREATE TRIGGER reject_bad BEFORE INSERT ON contents WHEN NEW.title='bad' BEGIN SELECT RAISE(ABORT,'test rejection'); END").run();
    await expect(commitImport(database, contents([row("B", "id2"), row("bad", "id3")].join("\n")), "file", null, "two")).rejects.toThrow();
    expect(await database.prepare("SELECT COUNT(*) AS count FROM imported_row_keys").first()).toEqual({ count: 0 });
  } finally { dispose(); }
});

it.each(["batch", "ledger"])("previews %s unique collisions across different record IDs before restore", async (kind) => {
  const source = createSqliteDatabase(); const destination = createSqliteDatabase();
  try {
    for (const db of [source.database, destination.database]) await db.prepare("INSERT INTO accounts(id,platform,name,created_at,updated_at) VALUES('shared','wechat','测试','now','now')").run();
    await commitImport(source.database, contents(row("A", "id1")), "file", null, "source");
    await commitImport(destination.database, contents(row(kind === "batch" ? "B" : "A", kind === "batch" ? "id2" : "id1")), "file", null, kind === "batch" ? "source" : "destination");
    const { backup } = await createPortableBackup(source.database);
    expect(await previewPortableBackup(destination.database, backup)).toMatchObject({ canRestore: false, conflicts: expect.any(Number) });
    await expect(restorePortableBackup(destination.database, backup)).rejects.toThrow(/冲突/);
    expect(await destination.database.prepare("SELECT COUNT(*) AS count FROM backup_records").first()).toEqual({ count: 0 });
  } finally { source.dispose(); destination.dispose(); }
});

it("roundtrips schema6 ledger and accepts a schema5 file with empty ledger", async () => {
  const source = createSqliteDatabase(); const destination = createSqliteDatabase();
  try {
    await commitImport(source.database, contents(row("A", "id1")), "file", null, "source");
    const { backup } = await createPortableBackup(source.database);
    expect(backup.schemaVersion).toBe(7);
    expect(backup.tables.imported_row_keys).toHaveLength(1);
    await restorePortableBackup(destination.database, backup);
    expect(await commitImport(destination.database, contents(row("A", "id1")), "file", null, "reordered")).toMatchObject({ successRows: 0, duplicateRows: 1 });
    const legacy = structuredClone(backup);
    legacy.schemaVersion = 5;
    delete legacy.tables.account_aliases;
    delete legacy.tables.imported_row_keys;
    expect(await previewPortableBackup(destination.database, await resign(legacy))).toMatchObject({ canRestore: true, counts: { imported_row_keys: 0 } });
  } finally { source.dispose(); destination.dispose(); }
});

it.each([ ["contents", true], ["finance", true], ["contents", false], ["finance", false] ] as const)("adopts historical nohash %s stable=%s by occurrence without transferring rollback ownership", async (target, stable) => {
  const { database, dispose } = createSqliteDatabase();
  const preview = (names: string[]) => target === "contents" ? contents(names.map((name) => row(name, stable ? name : "")).join("\n")) : previewImport("platform,account,amount,date,external_id\n" + names.map((name) => `wechat,测试,${name === "A" ? 10 : name === "B" ? 20 : 30},2026-10-26,${stable ? name : ""}`).join("\n"), "finance");
  try {
    const legacy = await commitImport(database, preview(["A", "A", "B"]));
    const adopted = await commitImport(database, preview(["B", "A", "C", "A"]), "file", null, "first-upgrade");
    expect(adopted).toMatchObject({ successRows: 1, duplicateRows: 3 });
    const table = target === "finance" ? "finance_entries" : "contents";
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE deleted_at IS NULL`).first()).toEqual({ count: 4 });
    await rollbackImport(database, adopted.batchId);
    expect(await database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE deleted_at IS NULL`).first()).toEqual({ count: 3 });
    expect(await commitImport(database, preview(["A", "B"]), "file", null, "again")).toMatchObject({ successRows: 0, duplicateRows: 2 });
    await rollbackImport(database, legacy.batchId);
    expect(await database.prepare("SELECT COUNT(*) AS count FROM imported_row_keys").first()).toEqual({ count: 0 });
  } finally { dispose(); }
});

it.each(["import_batches", "imported_row_keys"])("previews internal unique collisions in %s", async (table) => {
  const source = createSqliteDatabase(); const destination = createSqliteDatabase();
  try {
    await commitImport(source.database, contents(row("A", "id1")), "file", null, "one");
    const { backup } = await createPortableBackup(source.database);
    backup.tables[table].push({ ...backup.tables[table][0], id: "different-id" });
    expect(await previewPortableBackup(destination.database, await resign(backup))).toMatchObject({ canRestore: false, conflicts: 1 });
  } finally { source.dispose(); destination.dispose(); }
});

it.each(["account", "content", "owner"])("rejects backup active relationships with invalid %s before green preview", async (kind) => {
  const source = createSqliteDatabase(); const destination = createSqliteDatabase();
  try {
    await commitImport(source.database, contents(row("A")), "file", null, "one");
    const { backup } = await createPortableBackup(source.database);
    if (kind === "account") backup.tables.accounts[0].deleted_at = "now";
    else {
      const c = backup.tables.contents[0];
      await source.database.prepare("INSERT INTO reviews(id,content_id,account_id,title,created_at,updated_at) VALUES('r',?,?,'复盘','now','now')").bind(c.id, c.account_id).run();
      const withReview = (await createPortableBackup(source.database)).backup;
      backup.tables = withReview.tables;
      if (kind === "content") backup.tables.contents[0].deleted_at = "now";
      else {
        backup.tables.accounts.push({ ...backup.tables.accounts[0], id: "other", name: "其他账号" });
        backup.tables.reviews[0].account_id = "other";
      }
    }
    await expect(previewPortableBackup(destination.database, await resign(backup))).rejects.toThrow(/关联|删除|归档/);
  } finally { source.dispose(); destination.dispose(); }
});
