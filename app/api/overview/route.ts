import { createAccountRepository } from "../../../lib/repositories/accounts";
import { createContentRepository } from "../../../lib/repositories/contents";
import { createFinanceRepository } from "../../../lib/repositories/finance";
import { localJson, withLocalDatabase } from "../../../lib/http/local-api";
import type { DatabaseClient } from "../../../lib/repositories/database";

export async function createOverviewResponse(_request: Request, database: DatabaseClient | undefined) {
  if (!database) return localJson({ message: "本地数据库不可用。" }, 503);
  try {
    // Every supported window ends today in Beijing. Exclude future days before LIMIT,
    // then the client can apply any lower bound without losing an eligible sample.
    const tomorrow = new Date(Math.floor((Date.now() + 8 * 3600000) / 86400000) * 86400000 + 16 * 3600000);
    const [accounts, contents, finance, snapshots] = await Promise.all([
      createAccountRepository(database).list(), createContentRepository(database).list(), createFinanceRepository(database).list(),
      database.prepare(`
        SELECT s.id, s.content_id AS contentId, s.captured_at AS capturedAt,
               s.views, s.likes, s.comments, s.saves, s.shares
        FROM contents c JOIN content_snapshots s ON s.id = (
          SELECT id FROM content_snapshots
          WHERE content_id = c.id AND captured_at < ?
          ORDER BY captured_at DESC, rowid ASC LIMIT 1
        )
        WHERE c.deleted_at IS NULL
      `).bind(tomorrow.toISOString()).all(),
    ]);
    return localJson({ accounts, contents, finance, snapshots: snapshots.results });
  } catch { return localJson({ message: "看板数据读取失败，请重试；现有记录不会改变。" }, 503); }
}
export async function GET(request: Request) { return withLocalDatabase(request, createOverviewResponse); }
