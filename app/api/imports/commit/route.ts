import { commitImport, previewImport } from "../../../../lib/imports/service";
import type { ImportTarget } from "../../../../lib/imports/parser";
import { mapImportRows } from "../../../../lib/imports/parser";
import { readImportFile } from "../../../../lib/imports/file";
import type { DatabaseClient } from "../../../../lib/repositories/database";
import { loadRuntimeEnvironment } from "../../health/route";
import { assertSameOrigin } from "../../../../lib/http/same-origin";
import { createPortableBackup } from "../../../../lib/backup/portable";
import { sha256Hex } from "../../../../lib/backup/manifest";

export async function createImportCommitResponse(request: Request, database?: DatabaseClient) {
  const requestId = `mc-${crypto.randomUUID()}`;
  if (!database) return Response.json({ error: { code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。", requestId } }, { status: 503 });
  try {
    assertSameOrigin(request);
    const contentType = request.headers.get("content-type") ?? "";
    let target: ImportTarget | undefined;
    let text: string | undefined;
    let fileName: string | null = null;
    let preview: ReturnType<typeof previewImport>;
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      target = String(form.get("target") ?? "") as ImportTarget;
      const file = form.get("file");
      if (!(file instanceof File)) throw new Error("请选择 CSV 或 Excel 文件。");
      fileName = file.name;
      const rows = await readImportFile(file);
      preview = { target, totalRows: rows.length, ...mapImportRows(rows, target) };
    } else {
      const body = await request.json() as { text?: string; target?: ImportTarget; source?: string; fileName?: string };
      target = body.target;
      text = body.text;
      fileName = body.fileName ?? null;
      if (!text || !target) return Response.json({ error: { code: "IMPORT_INPUT_REQUIRED", message: "请提供文件内容和导入目标。", requestId } }, { status: 400 });
      preview = previewImport(text, target);
    }
    if (!target || !["accounts", "contents", "finance"].includes(target)) throw new Error("导入目标无效。");
    if (!preview.valid.length) throw new Error("没有可写入的有效行，请先修正错误。");
    await createPortableBackup(database);
    const inputHash = await sha256Hex(JSON.stringify({ target, valid: preview.valid }));
    const data = await commitImport(database, preview, "file", fileName, inputHash);
    return Response.json({ data, meta: { requestId } }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: { code: "IMPORT_COMMIT_FAILED", message: error instanceof Error ? error.message : "导入失败。", requestId } }, { status: 400 });
  }
}

export async function POST(request: Request) { return configured(request); }
async function loadWorkerBindings() { const { env } = await import("cloudflare:workers"); return env as unknown as Record<string, string | undefined> & { DB?: DatabaseClient }; }
async function configured(request: Request) { const bindings = await loadRuntimeEnvironment(loadWorkerBindings, process.env); return createImportCommitResponse(request, (bindings as { DB?: DatabaseClient }).DB); }
