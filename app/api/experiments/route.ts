
import { createExperimentRepository, type ExperimentRecord } from "../../../lib/repositories/experiments";
import { validateRecordDate } from "../../../lib/repositories/accounts";
import type { DatabaseClient } from "../../../lib/repositories/database";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { loadRuntimeEnvironment } from "../health/route";
import { resolveRuntimeConfig } from "../../../lib/runtime/mode";

type RuntimeEnvironment = Record<string, string | undefined>;
function json(data: unknown, status = 200, requestId = `mc-${crypto.randomUUID()}`) {
  return Response.json({ data, meta: { requestId } }, { status, headers: { "cache-control": "no-store" } });
}

export async function createExperimentsResponse(request: Request, database: DatabaseClient | undefined, requestId: string) {
  if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return json({ code: "METHOD_NOT_ALLOWED", message: "不支持此操作。" }, 405, requestId);
  if (request.method !== "GET") {
    try { assertSameOrigin(request); } catch (error) { return json({ code: "ORIGIN_REJECTED", message: error instanceof Error ? error.message : "拒绝跨站操作。" }, 403, requestId); }
  }
  if (!database) return json({ code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。" }, 503, requestId);
  try {
    const repository = createExperimentRepository(database);
    const id = new URL(request.url).searchParams.get("id");
    if ((request.method === "PATCH" || request.method === "DELETE") && !id) return json({ code: "ID_REQUIRED", message: "请选择要操作的记录。" }, 400, requestId);
    const existing = id ? await repository.findById(id) : null;
    const found = Boolean(existing);
    if (id && !found) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
    if (request.method === "GET") {
      if (id) return json(existing, 200, requestId);
      return json(await repository.list(), 200, requestId);
    }
    const timestamp = new Date().toISOString();
    if (request.method === "DELETE") {
      await repository.remove(id!);
      return json({ id, deleted: true }, 200, requestId);
    }
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("请提交有效的记录对象。");
    const body = { ...{ name: "", goal: "", hypothesis: "", variable: "", control: null, primaryMetric: "", guardrailMetric: null, startsAt: null, endsAt: null, status: "draft", result: null, conclusion: null }, ...(request.method === "PATCH" ? existing : {}), ...raw } as ExperimentRecord;
    const input = body;
    for (const field of ["control", "guardrailMetric", "result", "conclusion"] as const) {
      if (input[field] !== null && typeof input[field] !== "string") throw new Error("实验的对照、护栏指标、结果和结论须填写文字或留空。");
    }
    for (const field of ["name", "goal", "hypothesis", "variable", "primaryMetric"] as const) {
      if (typeof input[field] !== "string" || !input[field].trim()) throw new Error("请完整填写实验名称、目标、假设、变量和核心指标。");
      input[field] = input[field].trim();
    }
    if (!["draft", "running", "completed", "cancelled"].includes(input.status)) throw new Error("实验状态无效。");
    input.startsAt = validateRecordDate(input.startsAt); input.endsAt = validateRecordDate(input.endsAt);
    if (input.startsAt && input.endsAt && input.endsAt < input.startsAt) throw new Error("实验结束时间不能早于开始时间。");
    if (request.method === "PATCH") {
      const updated = await repository.update(id!, input, timestamp);
      if (!updated) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
      return json(updated, 200, requestId);
    }
    return json(await repository.insert({ ...input, id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp }), 201, requestId);
  } catch (error) {
    const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : "保存失败，请检查填写内容和关联记录后重试。";
    return json({ code: "EXPERIMENTS_INVALID", message }, 400, requestId);
  }
}

async function loadWorkerBindings() { const { env } = await import("cloudflare:workers"); return env as unknown as RuntimeEnvironment & { DB?: DatabaseClient }; }
async function configured(request: Request) {
  const bindings = await loadRuntimeEnvironment(loadWorkerBindings, process.env);
  const runtime = resolveRuntimeConfig(bindings, process.env.NODE_ENV);
  return createExperimentsResponse(request, runtime.mode === "demo" ? undefined : (bindings as RuntimeEnvironment & { DB?: DatabaseClient }).DB, `mc-${crypto.randomUUID()}`);
}
export async function GET(request: Request) { return configured(request); }
export async function POST(request: Request) { return configured(request); }
export async function PATCH(request: Request) { return configured(request); }
export async function DELETE(request: Request) { return configured(request); }
