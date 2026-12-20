import type { DatabaseClient } from "../../../lib/repositories/database";
import { localJson, withLocalDatabase } from "../../../lib/http/local-api";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { createPortableBackup, previewPortableBackup, restorePortableBackup } from "../../../lib/backup/portable";

export async function createSafetyResponse(request: Request, database: DatabaseClient | undefined) {
  if (!database) return localJson({ message: "本地数据库不可用。" }, 503);
  try {
    if (request.method === "GET") {
      const id = new URL(request.url).searchParams.get("id");
      if (id) {
        const record = await database.prepare("SELECT payload FROM backup_records WHERE id=?").bind(id).first<{ payload: string }>();
        if (!record) return localJson({ message: "备份不存在。" }, 404);
        return new Response(record.payload, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="creator-base-backup.json"', "cache-control": "no-store" } });
      }
      return localJson((await database.prepare("SELECT id,created_at AS createdAt,checksum FROM backup_records ORDER BY created_at DESC LIMIT 30").all()).results);
    }
    assertSameOrigin(request);
    if (request.method !== "POST") return localJson({ message: "不支持此操作。" }, 405);
    if (Number(request.headers.get("content-length") ?? 0) > 22 * 1024 * 1024) throw new Error("文件超过20MB，请使用本地恢复工具。");
    const body = await request.json() as { action: string; backup?: unknown; confirmation?: string };
    if (body.action === "create") {
      const { id, backup } = await createPortableBackup(database);
      return localJson({ id, createdAt: backup.createdAt, checksum: backup.checksum }, 201);
    }
    if (body.action === "preview") {
      const { counts, newRows, existingRows, conflicts, canRestore } = await previewPortableBackup(database, body.backup);
      return localJson({ counts, newRows, existingRows, conflicts, canRestore });
    }
    if (body.action === "restore" && body.confirmation === "合并恢复") return localJson(await restorePortableBackup(database, body.backup));
    throw new Error("请先预演并确认合并恢复；不会覆盖当前记录。");
  } catch (error) { return localJson({ message: error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "备份操作失败，当前数据未被覆盖，请检查文件或重试。" }, 400); }
}
export async function GET(request: Request) { return withLocalDatabase(request, createSafetyResponse); }
export async function POST(request: Request) { return withLocalDatabase(request, createSafetyResponse); }
