
import { createReviewRepository, type ReviewRecord } from "../../../lib/repositories/reviews";
import { assertRecordLinks, validateRecordDate } from "../../../lib/repositories/accounts";
import type { DatabaseClient } from "../../../lib/repositories/database";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { loadRuntimeEnvironment } from "../health/route";
import { resolveRuntimeConfig } from "../../../lib/runtime/mode";

type RuntimeEnvironment = Record<string, string | undefined>;
function json(data: unknown, status = 200, requestId = `mc-${crypto.randomUUID()}`) {
  return Response.json({ data, meta: { requestId } }, { status, headers: { "cache-control": "no-store" } });
}

export async function createReviewsResponse(request: Request, database: DatabaseClient | undefined, requestId: string) {
  if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return json({ code: "METHOD_NOT_ALLOWED", message: "不支持此操作。" }, 405, requestId);
  if (request.method !== "GET") {
    try { assertSameOrigin(request); } catch (error) { return json({ code: "ORIGIN_REJECTED", message: error instanceof Error ? error.message : "拒绝跨站操作。" }, 403, requestId); }
  }
  if (!database) return json({ code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。" }, 503, requestId);
  try {
    const repository = createReviewRepository(database);
    const id = new URL(request.url).searchParams.get("id");
    if ((request.method === "PATCH" || request.method === "DELETE") && !id) return json({ code: "ID_REQUIRED", message: "请选择要操作的记录。" }, 400, requestId);
    const existing = id ? await repository.findById(id) : null;
    const found = Boolean(existing);
    if (id && !found) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
    if (request.method === "GET") {
      if (id) return json(existing, 200, requestId);
      const status = new URL(request.url).searchParams.get("status");
      if (status && !["open", "in-progress", "done", "archived"].includes(status)) throw new Error("复盘状态无效。");
      return json(await repository.list((status ?? undefined) as ReviewRecord["status"] | undefined), 200, requestId);
    }
    const timestamp = new Date().toISOString();
    if (request.method === "DELETE") {
      await repository.remove(id!);
      return json({ id, deleted: true }, 200, requestId);
    }
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("请提交有效的记录对象。");
    const body = { ...{ accountId: null, contentId: null, title: "", highlight: null, problem: null, hypothesis: null, nextAction: null, evidence: null, status: "open", reviewedAt: null }, ...(request.method === "PATCH" ? existing : {}), ...raw } as ReviewRecord;
    const input = body;
    for (const field of ["highlight", "problem", "hypothesis", "evidence", "nextAction", "accountId", "contentId"] as const) if (input[field] !== null && typeof input[field] !== "string") throw new Error("复盘字段格式无效，请填写文字。");
    if (typeof input.title !== "string" || !input.title.trim()) throw new Error("请填写复盘标题。");
    input.title = input.title.trim();
    if (!["open", "in-progress", "done", "archived"].includes(input.status)) throw new Error("复盘状态无效。");
    if (!input.accountId && !input.contentId) throw new Error("请选择复盘关联的账号或内容。");
    validateRecordDate(input.reviewedAt);
    await assertRecordLinks(database, input.accountId, input.contentId);
    if (request.method === "PATCH") {
      const updated = await repository.update(id!, input, timestamp);
      if (!updated) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
      return json(updated, 200, requestId);
    }
    return json(await repository.insert({ ...input, id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp }), 201, requestId);
  } catch (error) {
    const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : "保存失败，请检查填写内容和关联记录后重试。";
    return json({ code: "REVIEWS_INVALID", message }, 400, requestId);
  }
}

async function loadWorkerBindings() { const { env } = await import("cloudflare:workers"); return env as unknown as RuntimeEnvironment & { DB?: DatabaseClient }; }
async function configured(request: Request) {
  const bindings = await loadRuntimeEnvironment(loadWorkerBindings, process.env);
  const runtime = resolveRuntimeConfig(bindings, process.env.NODE_ENV);
  return createReviewsResponse(request, runtime.mode === "demo" ? undefined : (bindings as RuntimeEnvironment & { DB?: DatabaseClient }).DB, `mc-${crypto.randomUUID()}`);
}
export async function GET(request: Request) { return configured(request); }
export async function POST(request: Request) { return configured(request); }
export async function PATCH(request: Request) { return configured(request); }
export async function DELETE(request: Request) { return configured(request); }
