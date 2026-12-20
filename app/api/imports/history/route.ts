import type { DatabaseClient } from "../../../../lib/repositories/database";
import { localJson, withLocalDatabase } from "../../../../lib/http/local-api";
export async function createImportHistoryResponse(_request: Request, database: DatabaseClient | undefined) {
  if (!database) return localJson({ message: "本地数据库不可用。" }, 503);
  try {
    const result = await database.prepare("SELECT id AS batchId,target,file_name AS fileName,status,total_rows AS totalRows,success_rows AS successRows,failed_rows AS failedRows,duplicate_rows AS duplicateRows,conflict_rows AS conflictRows,created_at AS createdAt,error_summary AS errorSummary FROM import_batches ORDER BY created_at DESC LIMIT 100").all<Record<string, unknown>>();
    return localJson(result.results.map(({ errorSummary, ...row }) => {
      let receipt = null;
      if (row.target === "workspace" && typeof errorSummary === "string") { try { receipt = JSON.parse(errorSummary).receipt ?? null; } catch { /* Legacy batches can carry plain-text errors. */ } }
      return { ...row, receipt };
    }));
  }
  catch { return localJson({ message: "暂时无法读取导入历史，请重试。" }, 503); }
}
export async function GET(request: Request) { return withLocalDatabase(request, createImportHistoryResponse); }
