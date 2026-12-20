import { withLocalDatabase, localJson } from "../../../../lib/http/local-api";
import { assertSameOrigin } from "../../../../lib/http/same-origin";
import { readImportFile } from "../../../../lib/imports/file";
import { planReconciliation } from "../../../../lib/imports/reconcile";
import { createPortableBackup } from "../../../../lib/backup/portable";
import type { DatabaseClient } from "../../../../lib/repositories/database";

export async function createReconcileResponse(request: Request, database?: DatabaseClient) {
  if (!database) return localJson({ message: "本地数据库不可用。" }, 503);
  try {
    assertSameOrigin(request);
    const form = await request.formData(); const file = form.get("file");
    if (!(file instanceof File) || file.size > 20 * 1024 * 1024) throw new Error("请选择不超过20MB的原始 CSV / XLSX。");
    const rows = await readImportFile(file);
    const plan = await planReconciliation(database, rows, file.name);
    const receipt = plan.receipt;
    // State-sensitive preview receipt; a changed source or business database requires a fresh preview.
    const token = plan.token;
    if (form.get("action") !== "commit") return localJson({ receipt, token });
    if (form.get("token") !== token) throw new Error("数据或原文件已变化，请重新预览整表对账。");
    if (receipt.conflicts.length) throw new Error("仍有匹配冲突，未写入任何业务记录，请先查看对账明细。");
    const db = database as DatabaseClient & { batch?: (statements: typeof plan.statements) => Promise<unknown> };
    if (!db.batch) throw new Error("数据库不支持原子写入，请重启本地服务。");
    const backup = await createPortableBackup(database);
    try { await db.batch(plan.statements); }
    catch { throw new Error("数据在写入前发生变化或约束校验失败，业务写入已整体撤销，请重新预览对账。"); }
    return localJson({ receipt, backupId: backup.id }, 201);
  } catch (error) { return localJson({ message: error instanceof Error ? error.message : "整表补齐失败，未覆盖原数据。" }, 400); }
}
export async function POST(request: Request) { return withLocalDatabase(request, createReconcileResponse); }
