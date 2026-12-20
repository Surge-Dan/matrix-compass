import { accountChange, accountReferences } from "../../../lib/application/account-change";
import { UNASSIGNED_ACCOUNT_NAME } from "../../../lib/imports/attribution";
import { validateAccountInput } from "../../../lib/domain/account";
import { createAccountRepository, type AccountRecord } from "../../../lib/repositories/accounts";

import type { DatabaseClient } from "../../../lib/repositories/database";
import { assertSameOrigin } from "../../../lib/http/same-origin";
import { loadRuntimeEnvironment } from "../health/route";
import { resolveRuntimeConfig } from "../../../lib/runtime/mode";

type RuntimeEnvironment = Record<string, string | undefined>;
function json(data: unknown, status = 200, requestId = `mc-${crypto.randomUUID()}`) {
  return Response.json({ data, meta: { requestId } }, { status, headers: { "cache-control": "no-store" } });
}

export async function createAccountsResponse(request: Request, database: DatabaseClient | undefined, requestId: string) {
  if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return json({ code: "METHOD_NOT_ALLOWED", message: "不支持此操作。" }, 405, requestId);
  if (request.method !== "GET") {
    try { assertSameOrigin(request); } catch (error) { return json({ code: "ORIGIN_REJECTED", message: error instanceof Error ? error.message : "拒绝跨站操作。" }, 403, requestId); }
  }
  if (!database) return json({ code: "DATABASE_UNAVAILABLE", message: "本地数据库不可用。" }, 503, requestId);
  try {
    const repository = createAccountRepository(database);
    const id = new URL(request.url).searchParams.get("id");
    if ((request.method === "PATCH" || request.method === "DELETE") && !id) return json({ code: "ID_REQUIRED", message: "请选择要操作的记录。" }, 400, requestId);
    const existing = id ? await repository.findById(id) : null;
    const found = Boolean(existing && existing.status !== "archived");
    if (id && !found) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
    if (request.method === "GET") {
      if (id && new URL(request.url).searchParams.get("references") === "1") {
        return json(await accountReferences(database, id), 200, requestId);
      }
      if (id) return json(existing, 200, requestId);
      return json(await repository.list(), 200, requestId);
    }
    if(existing?.name===UNASSIGNED_ACCOUNT_NAME) throw new Error("待归属是系统分类，不能修改或删除。");
    const timestamp = new Date().toISOString();
    if (request.method === "DELETE") {
      await repository.remove(id!, timestamp);
      return json({ id, deleted: true }, 200, requestId);
    }
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("请提交有效的记录对象。");
    const body = { ...{ platform: "", name: "", status: "active" }, ...(request.method === "PATCH" ? existing : {}), ...raw } as AccountRecord;
    const followers = body.currentFollowers == null || String(body.currentFollowers).trim() === "" ? null : Number(body.currentFollowers);
    if (followers !== null && (!Number.isSafeInteger(followers) || followers < 0)) throw new Error("粉丝量请填写非负整数。");
    const input = { ...validateAccountInput(body), positioning: body.positioning?.trim() || null, cadence: body.cadence?.trim() || null,
      topicDirections: body.topicDirections?.trim() || null, monetizationPaths: body.monetizationPaths?.trim() || null, currentFollowers: followers };
    if (!["wechat", "xiaohongshu", "douyin", "kuaishou", "bilibili"].includes(input.platform)) throw new Error("请选择有效平台。");
    if(input.name===UNASSIGNED_ACCOUNT_NAME) throw new Error("请勿使用系统保留名称。");
    const options=raw as {mergeInto?:string;preview?:boolean;token?:string};
    const collision=await repository.findByPlatformName(input.platform,input.name);
    if(collision && collision.id!==id) throw new Error("该平台已有同名账号，请使用合并账号。");
    if (request.method === "PATCH" && existing && (options.mergeInto || existing.platform!==input.platform)) {
      if(!options.preview && !options.token) throw new Error("请先预览关联记录，再确认修改平台或合并账号。");
      const target=options.mergeInto ? await repository.findById(options.mergeInto) : null;
      if(options.mergeInto && !target) throw new Error("目标账号不存在。");
      return json(await accountChange(database,existing,{...existing,...input},target,options.preview?undefined:options.token),200,requestId);
    }
    if(options.token || options.preview) throw new Error("账号已变化，请刷新后重试。");
    if (request.method === "PATCH") {
      const updated = await repository.update(id!, input, timestamp);
      if (!updated) return json({ code: "NOT_FOUND", message: "记录不存在或已删除。" }, 404, requestId);
      return json(updated, 200, requestId);
    }
    return json(await repository.insert({ ...input, id: crypto.randomUUID(), createdAt: timestamp, updatedAt: timestamp }), 201, requestId);
  } catch (error) {
    const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : "保存失败，请检查填写内容和关联记录后重试。";
    return json({ code: "ACCOUNTS_INVALID", message }, 400, requestId);
  }
}

async function loadWorkerBindings() { const { env } = await import("cloudflare:workers"); return env as unknown as RuntimeEnvironment & { DB?: DatabaseClient }; }
export async function createConfiguredAccountsResponse(request: Request, loadBindings = loadWorkerBindings, nodeEnvironment = process.env.NODE_ENV, fallbackEnvironment: RuntimeEnvironment = process.env) {
  const bindings = await loadRuntimeEnvironment(loadBindings, fallbackEnvironment);
  const runtime = resolveRuntimeConfig(bindings, nodeEnvironment);
  if (runtime.mode === "demo" && request.method === "GET") return json([]);
  return createAccountsResponse(request, runtime.mode === "demo" ? undefined : (bindings as RuntimeEnvironment & { DB?: DatabaseClient }).DB, `mc-${crypto.randomUUID()}`);
}
const configured = createConfiguredAccountsResponse;
export async function GET(request: Request) { return configured(request); }
export async function POST(request: Request) { return configured(request); }
export async function PATCH(request: Request) { return configured(request); }
export async function DELETE(request: Request) { return configured(request); }
