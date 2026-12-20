import { describe, expect, it } from "vitest";
import { createSqliteDatabase } from "../helpers/sqlite";
import { createMetricsResponse } from "../../app/api/metrics/route";
import { createSafetyResponse } from "../../app/api/safety/route";
import { commitImport, previewImport, rollbackImport } from "../../lib/imports/service";
import type { PortableBackup } from "../../lib/backup/portable";

const request = (url: string, data: unknown) => new Request(`http://localhost/${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
async function seed(database: ReturnType<typeof createSqliteDatabase>["database"]) {
  await database.prepare("INSERT INTO accounts(id,platform,name,active,created_at,updated_at) VALUES ('a','wechat','账号',1,'2026-10-26','2026-10-26')").run();
  await database.prepare("INSERT INTO contents(id,account_id,title,stage,planned_at,created_at,updated_at) VALUES ('c','a','作品','idea','2026-10-26T00:00:00Z','2026-10-26','2026-10-26')").run();
}
describe("durable local workflows", () => {
  it("rolls back all import writes if a database constraint fails midway", async () => {
    const { database, dispose } = createSqliteDatabase();
    try {
      await database.prepare("CREATE TRIGGER reject_bad BEFORE INSERT ON contents WHEN NEW.title='bad' BEGIN SELECT RAISE(ABORT,'test rejection'); END").run();
      const preview = previewImport("platform,account,title,date\nwechat,测试,good,2026-10-26\nwechat,测试,bad,2026-10-26", "contents");
      await expect(commitImport(database, preview)).rejects.toThrow();
      expect(await database.prepare("SELECT COUNT(*) AS count FROM contents").first()).toEqual({ count: 0 });
      expect(await database.prepare("SELECT COUNT(*) AS count FROM accounts").first()).toEqual({ count: 0 });
      expect(await database.prepare("SELECT COUNT(*) AS count FROM import_batches").first()).toEqual({ count: 0 });
    } finally { dispose(); }
  });
  it("atomically imports a full-size sheet and prevents replay of a committed batch", async () => {
    const { database, dispose } = createSqliteDatabase();
    try {
      const text = "platform,account,title,date\n" + Array.from({length:277}, (_, index) => `wechat,测试,作品${index},2026-10-26`).join("\n");
      const preview = previewImport(text, "contents");
      const result = await commitImport(database, preview, "file", "test.csv", "same-file-hash");
      expect(result.successRows).toBe(277);
      await expect(commitImport(database, preview, "file", "test.csv", "same-file-hash")).rejects.toThrow(/已导入|正在导入/);
      expect(await database.prepare("SELECT COUNT(*) AS count FROM contents WHERE deleted_at IS NULL").first()).toEqual({count:277});
      await rollbackImport(database, result.batchId);
      expect(await database.prepare("SELECT COUNT(*) AS count FROM contents WHERE deleted_at IS NULL").first()).toEqual({count:0});
    } finally { dispose(); }
  });
  it("persists and deletes real content snapshots and rejects orphan metrics", async () => {
    const { database, dispose } = createSqliteDatabase();
    try {
      await seed(database);
      expect((await createMetricsResponse(request("api/metrics", { contentId: "missing", capturedAt: "2026-10-26T00:00:00Z", views: 1 }), database)).status).toBe(404);
      const saved = await createMetricsResponse(request("api/metrics", { contentId: "c", capturedAt: "2026-10-26T00:00:00Z", views: 123 }), database);
      expect(saved.status).toBe(201);
      const { data } = await saved.json() as {data:{id:string}};
      const listed = await createMetricsResponse(new Request("http://localhost/api/metrics?contentId=c"), database);
      await expect(listed.json()).resolves.toMatchObject({data:[{ views: 123, likes: null }]});
      expect((await createMetricsResponse(new Request(`http://localhost/api/metrics?id=${data.id}`, { method: "DELETE" }), database)).status).toBe(200);
    } finally { dispose(); }
  });
  it("creates downloadable full backups and merges a verified file atomically", async () => {
    const source = createSqliteDatabase(); const destination = createSqliteDatabase();
    try {
      await seed(source.database);
      const created = await createSafetyResponse(request("api/safety", { action: "create" }), source.database);
      expect(created.status).toBe(201);
      const { data: record } = await created.json() as {data:{id:string}};
      const download = await createSafetyResponse(new Request(`http://localhost/api/safety?id=${record.id}`), source.database);
      const backup = await download.json() as PortableBackup;
      const preview = await createSafetyResponse(request("api/safety", { action: "preview", backup }), destination.database);
      await expect(preview.json()).resolves.toMatchObject({data:{ canRestore: true, newRows: 2, conflicts: 0 }});
      expect((await createSafetyResponse(request("api/safety", { action: "restore", backup, confirmation: "合并恢复" }), destination.database)).status).toBe(200);
      expect(await destination.database.prepare("SELECT title FROM contents WHERE id='c'").first()).toEqual({ title: "作品" });
      const again = await createSafetyResponse(request("api/safety", { action: "preview", backup }), destination.database);
      await expect(again.json()).resolves.toMatchObject({data:{ newRows: 0, existingRows: 2, conflicts: 0 }});
      await destination.database.prepare("UPDATE contents SET title='更新过' WHERE id='c'").run();
      const conflict = await createSafetyResponse(request("api/safety", { action: "restore", backup, confirmation: "合并恢复" }), destination.database);
      expect(conflict.status).toBe(400);
      expect(await destination.database.prepare("SELECT title FROM contents WHERE id='c'").first()).toEqual({ title: "更新过" });
      backup.checksum = "bad";
      expect((await createSafetyResponse(request("api/safety", { action: "preview", backup }), destination.database)).status).toBe(400);
    } finally { source.dispose(); destination.dispose(); }
  });
  it("rejects cross-site backup restore requests", async () => {
    const { database, dispose } = createSqliteDatabase();
    try {
      const response = await createSafetyResponse(new Request("http://localhost/api/safety", { method: "POST", headers: { origin: "https://evil.example" }, body: JSON.stringify({ action: "create" }) }), database);
      expect(response.status).toBe(400);
    } finally { dispose(); }
  });
});
