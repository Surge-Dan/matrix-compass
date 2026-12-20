import { rollbackImport } from "../../../../lib/imports/service";
import type { DatabaseClient } from "../../../../lib/repositories/database";
import { loadRuntimeEnvironment } from "../../health/route";
import { assertSameOrigin } from "../../../../lib/http/same-origin";
import { createPortableBackup } from "../../../../lib/backup/portable";

export async function createImportRollbackResponse(request: Request, database?: DatabaseClient) {
  const requestId = `mc-${crypto.randomUUID()}`;
  if (!database) return Response.json({ error: { code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。", requestId } }, { status: 503 });
  try {
    assertSameOrigin(request);
    const body = await request.json() as { batchId?: string };
    if (!body.batchId?.trim()) return Response.json({ error: { code: "IMPORT_BATCH_REQUIRED", message: "请选择需要回滚的批次。", requestId } }, { status: 400 });
    await createPortableBackup(database);
    return Response.json({ data: await rollbackImport(database, body.batchId), meta: { requestId } }, { status: 200, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: { code: "IMPORT_ROLLBACK_FAILED", message: error instanceof Error ? error.message : "Rollback failed", requestId } }, { status: 400 });
  }
}

export async function POST(request: Request) { return configured(request); }

async function loadWorkerBindings() {
  const { env } = await import("cloudflare:workers");
  return env as unknown as Record<string, string | undefined> & { DB?: DatabaseClient };
}

async function configured(request: Request) {
  const bindings = await loadRuntimeEnvironment(loadWorkerBindings, process.env);
  return createImportRollbackResponse(request, (bindings as { DB?: DatabaseClient }).DB);
}
