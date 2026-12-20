import type { DatabaseClient } from "../../../lib/repositories/database";
import { localJson, withLocalDatabase } from "../../../lib/http/local-api";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { validateMetricSnapshot } from "../../../lib/domain/metrics";

export async function createMetricsResponse(request: Request, database: DatabaseClient | undefined) {
  if (!database) return localJson({ message: "本地数据库不可用。" }, 503);
  try {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const contentId = url.searchParams.get("contentId");
      const rows = await database.prepare(`SELECT s.id, s.content_id AS contentId, s.captured_at AS capturedAt, s.views, s.likes, s.comments, s.saves, s.shares, s.source FROM content_snapshots s JOIN contents c ON c.id = s.content_id WHERE c.deleted_at IS NULL ${contentId ? "AND s.content_id = ?" : ""} ORDER BY s.captured_at DESC`).bind(...(contentId ? [contentId] : [])).all();
      return localJson(rows.results);
    }
    assertSameOrigin(request);
    if (request.method === "DELETE") {
      const id = url.searchParams.get("id");
      if (!id || !await database.prepare("SELECT id FROM content_snapshots WHERE id = ?").bind(id).first()) return localJson({ message: "表现快照不存在。" }, 404);
      await database.prepare("DELETE FROM content_snapshots WHERE id = ?").bind(id).run();
      return localJson({ id, deleted: true });
    }
    if (request.method !== "POST") return localJson({ message: "不支持此操作。" }, 405);
    const input = validateMetricSnapshot(await request.json());
    if (!await database.prepare("SELECT c.id FROM contents c JOIN accounts a ON a.id=c.account_id WHERE c.id=? AND c.deleted_at IS NULL AND a.deleted_at IS NULL").bind(input.contentId).first()) return localJson({ message: "关联作品不存在或已删除。" }, 404);
    const id = crypto.randomUUID();
    await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,views,likes,comments,saves,shares,source,created_at) VALUES (?,?,?,?,?,?,?,?,'manual',?)").bind(id, input.contentId, input.capturedAt, input.views, input.likes, input.comments, input.saves, input.shares, new Date().toISOString()).run();
    return localJson({ id, ...input, source: "manual" }, 201);
  } catch (error) { return localJson({ message: error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "表现数据保存失败，请检查输入或重试。" }, 400); }
}
export async function GET(request: Request) { return withLocalDatabase(request, createMetricsResponse); }
export async function POST(request: Request) { return withLocalDatabase(request, createMetricsResponse); }
export async function DELETE(request: Request) { return withLocalDatabase(request, createMetricsResponse); }
