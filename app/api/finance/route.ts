import { validateFinanceInput } from "../../../lib/domain/finance";
import { createFinanceRepository, type FinanceRecord } from "../../../lib/repositories/finance";
import { assertRecordLinks, validateRecordDate } from "../../../lib/repositories/accounts";
import type { DatabaseClient } from "../../../lib/repositories/database";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { loadRuntimeEnvironment } from "../health/route";
import { resolveRuntimeConfig } from "../../../lib/runtime/mode";

type RuntimeEnvironment = Record<string, string | undefined>;
function json(data: unknown, status = 200, requestId = `mc-${crypto.randomUUID()}`) {
  return Response.json({ data, meta: { requestId } }, { status, headers: { "cache-control": "no-store" } });
}

export async function createFinanceResponse(request: Request, database: DatabaseClient | undefined, requestId: string) {
  if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return json({ code: "METHOD_NOT_ALLOWED", message: "不支持此操作。" }, 405, requestId);
  if (request.method !== "GET") {
    try { assertSameOrigin(request); } catch (error) { return json({ code: "ORIGIN_REJECTED", message: error instanceof Error ? error.message : "拒绝跨站操作。" }, 403, requestId); }
  }
  if (!database) return json({ code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。" }, 503, requestId);
  try {
    const repository = createFinanceRepository(database);
    const id = new URL(request.url).searchParams.get("id");
    if ((request.method === "PATCH" || request.method === "DELETE") && !id) return json({ code: "ID_REQUIRED", message: "请选择要操作的记录。" }, 400, requestId);
    const existing = id ? await repository.findById(id) : null;
    const found = Boolean(existing);
    if (id && !found) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
    if (request.method === "GET") {
      if (id) return json(existing, 200, requestId);
      const [entries, summary, scope] = await Promise.all([repository.list(), repository.summary(), repository.currencyScope()]); return json({ entries, summary: { ...summary, ...scope } }, 200, requestId);
    }
    const timestamp = new Date().toISOString();
    if (request.method === "DELETE") {
      await repository.remove(id!, timestamp);
      return json({ id, deleted: true }, 200, requestId);
    }
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("请提交有效的记录对象。");
    const body = { ...{ accountId: "", contentId: null, direction: "", category: "", amountMinor: 0, currency: "CNY", occurredAt: "", settlementStatus: "pending", settledAmountMinor: 0, expectedSettlementAt: null, settledAt: null, counterparty: null, note: null }, ...(request.method === "PATCH" ? existing : {}), ...raw } as FinanceRecord;
    for (const value of [body.occurredAt, body.expectedSettlementAt, body.settledAt]) validateRecordDate(value);
    // The legacy domain validator restricts expenses to unpaid records. CRUD supports
    // paid expenses too; reuse its amount/date checks, then retain the real direction.
    if (body.direction !== "income" && body.direction !== "expense") throw new Error("收支方向无效。");
    const input = { ...validateFinanceInput({ ...body, direction: "income" }), direction: body.direction };
    if (input.currency !== "CNY") throw new Error("当前手工流水仅支持人民币 CNY，请按币种分别管理。");
    if (!Number.isSafeInteger(input.amountMinor) || !Number.isSafeInteger(input.settledAmountMinor)) throw new Error("金额超过可精确保存的范围。");
    for (const value of [input.occurredAt, input.expectedSettlementAt, input.settledAt]) validateRecordDate(value);
    if (input.settlementStatus === "partial" && !(input.settledAmountMinor > 0 && input.settledAmountMinor < input.amountMinor)) throw new Error("部分结算金额必须大于零且小于总金额。");
    if (["pending", "cancelled"].includes(input.settlementStatus) && input.settledAmountMinor !== 0) throw new Error("待结算或取消的记录不能填写已结算金额。");
    await assertRecordLinks(database, input.accountId, input.contentId);
    if (request.method === "PATCH") {
      const updated = await repository.update(id!, input, timestamp);
      if (!updated) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
      return json(updated, 200, requestId);
    }
    return json(await repository.insert({ ...input, id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp }), 201, requestId);
  } catch (error) {
    const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : "保存失败，请检查填写内容和关联记录后重试。";
    return json({ code: "FINANCE_INVALID", message }, 400, requestId);
  }
}

async function loadWorkerBindings() { const { env } = await import("cloudflare:workers"); return env as unknown as RuntimeEnvironment & { DB?: DatabaseClient }; }
async function configured(request: Request) {
  const bindings = await loadRuntimeEnvironment(loadWorkerBindings, process.env);
  const runtime = resolveRuntimeConfig(bindings, process.env.NODE_ENV);
  return createFinanceResponse(request, runtime.mode === "demo" ? undefined : (bindings as RuntimeEnvironment & { DB?: DatabaseClient }).DB, `mc-${crypto.randomUUID()}`);
}
export async function GET(request: Request) { return configured(request); }
export async function POST(request: Request) { return configured(request); }
export async function PATCH(request: Request) { return configured(request); }
export async function DELETE(request: Request) { return configured(request); }
