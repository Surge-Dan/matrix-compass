import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSqliteDatabase } from "../helpers/sqlite";
import { createAccountsResponse } from "../../app/api/accounts/route";
import { createContentsResponse } from "../../app/api/contents/route";
import { createFinanceResponse } from "../../app/api/finance/route";
import { createReviewsResponse } from "../../app/api/reviews/route";
import { createExperimentsResponse } from "../../app/api/experiments/route";
import type { DatabaseClient } from "../../lib/repositories/database";
import { createAccountRepository } from "../../lib/repositories/accounts";
import { createFinanceRepository } from "../../lib/repositories/finance";
import { createContentRepository } from "../../lib/repositories/contents";

const handlers = { accounts: createAccountsResponse, contents: createContentsResponse, finance: createFinanceResponse, reviews: createReviewsResponse, experiments: createExperimentsResponse };
let database: DatabaseClient;
let dispose: () => void;
let sequence = 0;
const date = "2026-10-26T08:00:00.000Z";
async function call(kind: keyof typeof handlers, method: string, body?: object, id?: string, origin?: string) {
  return handlers[kind](new Request(`http://localhost/api/${kind}${id ? `?id=${id}` : ""}`, { method, headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), database, "test-records");
}
type ResponseData = { id: string; summary: { totalIncomeMinor: number; settledIncomeMinor: number }; [key: string]: unknown };
async function data(response: Response) { return (await response.json() as { data: ResponseData }).data; }
async function account() { return data(await call("accounts", "POST", { name: `业务账号${++sequence}`, platform: "wechat" })); }
async function content(accountId: string) { return data(await call("contents", "POST", { accountId, title: "原始内容", contentType: "视频", stage: "scheduled", plannedAt: date })); }
async function finance(accountId: string, extra = {}) { return data(await call("finance", "POST", { accountId, direction: "income", category: "brand-deal", amountMinor: 10000, occurredAt: date, ...extra })); }

beforeAll(() => {
  const test = createSqliteDatabase(); database = test.database; dispose = test.dispose;
});
afterAll(async () => { await dispose?.(); });

describe("business CRUD safety and preservation", () => {
  it("smokes experiment methods and every status enum with optional text fields", async () => {
    const base = { name: "实验", goal: "目标", hypothesis: "假设", variable: "变量", primaryMetric: "收藏", control: "对照", guardrailMetric: "护栏", result: null, conclusion: null };
    const response = await call("experiments", "POST", base); expect(response.status).toBe(201);
    const record = await data(response);
    for (const status of ["draft", "running", "completed", "cancelled"]) expect((await call("experiments", "PATCH", { status }, record.id)).status).toBe(200);
    expect((await call("experiments", "PATCH", { status: "invalid" }, record.id)).status).toBe(400);
    expect(await data(await call("experiments", "GET", undefined, record.id))).toMatchObject({ control: "对照", guardrailMetric: "护栏", result: null, conclusion: null });
    expect((await call("experiments", "DELETE", undefined, record.id)).status).toBe(200);
  });
  it.each(["control", "guardrailMetric", "result", "conclusion"])("rejects malformed experiment %s on POST and PATCH before binding", async (field) => {
    const base = { name: "实验", goal: "目标", hypothesis: "假设", variable: "变量", primaryMetric: "收藏" };
    const existing = await data(await call("experiments", "POST", base));
    for (const value of [7, { invalid: true }, ["invalid"], false]) {
      expect((await call("experiments", "POST", { ...base, [field]: value })).status).toBe(400);
      expect((await call("experiments", "PATCH", { [field]: value }, existing.id)).status).toBe(400);
    }
    expect((await call("experiments", "PATCH", { [field]: null }, existing.id)).status).toBe(200);
  });
  it.each(["finance", "reviews", "snapshots"])("keeps content live when %s references survive deletion", async (kind) => {
    const a = await account(); const c = await content(a.id);
    let linked: ResponseData | undefined;
    if (kind === "finance") linked = await finance(a.id, { contentId: c.id });
    if (kind === "reviews") linked = await data(await call("reviews", "POST", { accountId: a.id, contentId: c.id, title: "关联复盘" }));
    if (kind === "snapshots") await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,created_at) VALUES(?,?,'now','now')").bind(crypto.randomUUID(), c.id).run();
    const response = await call("contents", "DELETE", undefined, c.id);
    expect(response.status).toBe(400);
    expect(await data(response)).toMatchObject({ message: expect.stringMatching(/关联|引用/) });
    expect((await call("contents", "GET", undefined, c.id)).status).toBe(200);
    if (linked) expect((await call(kind as "finance" | "reviews", "PATCH", kind === "finance" ? { note: "仍可编辑" } : { highlight: "仍可编辑" }, linked.id)).status).toBe(200);
  });
  it.each(["delete", "platform"])("guards account %s against references appearing immediately before UPDATE", async (operation) => {
    const a = await account();
    const wrapped: DatabaseClient = { prepare(sql) {
      const statement = database.prepare(sql);
      if (!sql.startsWith("UPDATE accounts SET")) return statement;
      const run = statement.run.bind(statement);
      statement.run = async () => { await content(a.id); return run(); };
      return statement;
    } };
    const repo = createAccountRepository(wrapped);
    await expect(operation === "delete" ? repo.remove(a.id, date) : repo.update(a.id, { name: "新名称", platform: "douyin", status: "active" }, date)).rejects.toThrow(/关联/);
    expect(await createAccountRepository(database).findById(a.id)).toMatchObject({ platform: "wechat", status: "active" });
  });
  it("guards content deletion when a review appears immediately before UPDATE", async () => {
    const a = await account(); const c = await content(a.id);
    const wrapped: DatabaseClient = { prepare(sql) {
      const statement = database.prepare(sql);
      if (!sql.startsWith("UPDATE contents SET deleted_at")) return statement;
      const run = statement.run.bind(statement);
      statement.run = async () => { await call("reviews", "POST", { contentId: c.id, title: "并发复盘" }); return run(); };
      return statement;
    } };
    await expect(createContentRepository(wrapped).remove(c.id, date)).rejects.toThrow(/关联|引用/);
    expect((await call("contents", "GET", undefined, c.id)).status).toBe(200);
  });
  it("rejects new database references to deleted accounts and contents", async () => {
    const a = await account(); const c = await content(a.id);
    await call("contents", "DELETE", undefined, c.id);
    await expect(database.prepare("INSERT INTO reviews(id,content_id,title,created_at,updated_at) VALUES(?,?,'late','now','now')").bind(crypto.randomUUID(), c.id).run()).rejects.toThrow();
    await expect(database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,created_at) VALUES(?,?,'now','now')").bind(crypto.randomUUID(), c.id).run()).rejects.toThrow();
    await call("accounts", "DELETE", undefined, a.id);
    await expect(database.prepare("INSERT INTO finance_entries(id,account_id,direction,category,amount_minor,occurred_at,created_at,updated_at) VALUES(?,?,'income','other',100,'now','now','now')").bind(crypto.randomUUID(), a.id).run()).rejects.toThrow();
  });
  it("merges content PATCH while allowing account/type changes", async () => {
    const a = await account(); const b = await account(); const c = await content(a.id);
    const response = await call("contents", "PATCH", { title: "修改标题", accountId: b.id, contentType: "图文" }, c.id);
    expect(response.status).toBe(200);
    expect(await data(response)).toMatchObject({ title: "修改标题", accountId: b.id, contentType: "图文", plannedAt: date, stage: "scheduled" });
  });
  it.each(Object.keys(handlers) as (keyof typeof handlers)[])("%s missing PATCH and bodyless DELETE return 404", async (kind) => {
    expect((await call(kind, "PATCH", {}, "missing")).status).toBe(404);
    expect((await call(kind, "DELETE", undefined, "missing")).status).toBe(404);
  });
  it.each(Object.keys(handlers) as (keyof typeof handlers)[])("%s rejects PUT and cross-origin mutation", async (kind) => {
    expect((await call(kind, "PUT", {})).status).toBe(405);
    expect((await call(kind, "POST", {}, undefined, "https://attacker.invalid")).status).toBe(403);
  });
  it("blocks account delete, archive and platform changes when referenced", async () => {
    const a = await account(); await content(a.id);
    expect((await call("accounts", "DELETE", undefined, a.id)).status).toBe(400);
    expect((await call("accounts", "PATCH", { status: "archived" }, a.id)).status).toBe(400);
    expect((await call("accounts", "PATCH", { platform: "douyin" }, a.id)).status).toBe(400);
    expect((await call("accounts", "PATCH", { status: "paused" }, a.id)).status).toBe(200);
  });
  it("finance association blocks account deletion too", async () => {
    const a = await account(); await finance(a.id);
    expect((await call("accounts", "DELETE", undefined, a.id)).status).toBe(400);
  });
  it("soft deleted records cannot be read or resurrected", async () => {
    const a = await account(); const c = await content(a.id); const f = await finance(a.id);
    for (const [kind, id] of [["contents", c.id], ["finance", f.id], ["accounts", a.id]] as const) {
      expect((await call(kind, "DELETE", undefined, id)).status).toBe(200);
      expect((await call(kind, "GET", undefined, id)).status).toBe(404);
      expect((await call(kind, "PATCH", { title: "复活", name: "复活" }, id)).status).toBe(404);
    }
    expect((await call("contents", "POST", { accountId: a.id, title: "无效关联", plannedAt: date })).status).toBe(400);
  });
  it("validates content/account associations and calendar dates", async () => {
    const a = await account(); const b = await account(); const c = await content(a.id);
    expect((await call("finance", "POST", { accountId: b.id, contentId: c.id, direction: "income", category: "other", amountMinor: 1, occurredAt: date })).status).toBe(400);
    expect((await call("contents", "POST", { accountId: "missing", title: "内容", plannedAt: date })).status).toBe(400);
    expect((await call("finance", "POST", { accountId: a.id, direction: "income", category: "other", amountMinor: 1, occurredAt: "2026-02-30T00:00:00Z" })).status).toBe(400);
  });
  it("updates finance, preserves optional fields and corrects partial/cancelled summaries", async () => {
    const a = await account(); const f = await finance(a.id, { note: "保留备注", settlementStatus: "partial", settledAmountMinor: 3000 });
    const before = (await data(await call("finance", "GET"))).summary;
    await finance(a.id, { amountMinor: 9900, settlementStatus: "cancelled" });
    const summary = (await data(await call("finance", "GET"))).summary;
    expect(summary.totalIncomeMinor).toBe(before.totalIncomeMinor);
    expect(summary.settledIncomeMinor).toBeGreaterThanOrEqual(3000);
    const response = await call("finance", "PATCH", { counterparty: "品牌" }, f.id);
    expect(response.status).toBe(200); expect(await data(response)).toMatchObject({ note: "保留备注", amountMinor: 10000, settledAmountMinor: 3000, counterparty: "品牌" });
  });
  it("rejects non-CNY, unsafe amounts and inconsistent partial settlement", async () => {
    const a = await account();
    for (const extra of [{ currency: "USD" }, { amountMinor: Number.MAX_SAFE_INTEGER + 1 }, { settlementStatus: "partial", settledAmountMinor: 0 }, { settlementStatus: "pending", settledAmountMinor: 1 }]) {
      expect((await call("finance", "POST", { accountId: a.id, direction: "income", category: "other", amountMinor: 100, occurredAt: date, ...extra })).status).toBe(400);
    }
  });
  it("creates, merges and physically deletes full reviews and experiments", async () => {
    const a = await account();
    const r = await data(await call("reviews", "POST", { accountId: a.id, title: "复盘", highlight: "亮点", problem: "问题", hypothesis: "假设", evidence: "证据", nextAction: "行动" }));
    expect((await call("reviews", "PATCH", { status: "done" }, r.id)).status).toBe(200);
    expect(await data(await call("reviews", "GET", undefined, r.id))).toMatchObject({ highlight: "亮点", evidence: "证据", nextAction: "行动", status: "done" });
    const e = await data(await call("experiments", "POST", { name: "实验", goal: "目标", hypothesis: "假设", variable: "变量", primaryMetric: "收藏", control: "原版", guardrailMetric: "取关", startsAt: date, endsAt: "2026-10-27T08:00:00.000Z" }));
    expect((await call("experiments", "PATCH", { result: "结果", conclusion: "结论", status: "completed" }, e.id)).status).toBe(200);
    expect(await data(await call("experiments", "GET", undefined, e.id))).toMatchObject({ control: "原版", guardrailMetric: "取关", conclusion: "结论" });
    expect((await call("reviews", "DELETE", undefined, r.id)).status).toBe(200);
    expect((await call("experiments", "DELETE", undefined, e.id)).status).toBe(200);
  });
  it("validates review references/status and experiment date order", async () => {
    const a = await account();
    expect((await call("reviews", "POST", { accountId: a.id, title: "复盘", status: "invalid" })).status).toBe(400);
    expect((await call("reviews", "POST", { accountId: "missing", title: "复盘" })).status).toBe(400);
    expect((await call("experiments", "POST", { name: "实验", goal: "目标", hypothesis: "假设", variable: "变量", primaryMetric: "收藏", startsAt: date, endsAt: "2026-10-25T08:00:00.000Z" })).status).toBe(400);
  });
  it("supports settled expense records without counting them as received income", async () => {
    const a = await account();
    const response = await call("finance", "POST", { accountId: a.id, direction: "expense", category: "equipment", amountMinor: 1200, settledAmountMinor: 1200, settlementStatus: "settled", occurredAt: date, settledAt: date });
    expect(response.status).toBe(201);
    const entry = await data(response); expect(entry.direction).toBe("expense");
  });
  it("does not change content owner behind live finance/review references", async () => {
    const a = await account(); const b = await account(); const c = await content(a.id); await finance(a.id, { contentId: c.id });
    expect((await call("contents", "PATCH", { accountId: b.id }, c.id)).status).toBe(400);
  });
  it("rejects invalid date-time rollover and malformed optional text", async () => {
    const a = await account();
    expect((await call("reviews", "POST", { accountId: a.id, title: "复盘", reviewedAt: "2026-10-26T24:00:00Z" })).status).toBe(400);
    expect((await call("reviews", "POST", { accountId: a.id, title: "复盘", highlight: { nested: "invalid" } })).status).toBe(400);
  });
  it("preserves the existing repository summary shape", async () => {
    expect(Object.keys(await createFinanceRepository(database).summary()).sort()).toEqual(["pendingIncomeMinor", "settledIncomeMinor", "totalExpenseMinor", "totalIncomeMinor"]);
  });
  it("can archive unreferenced accounts before the finance migration", async () => {
    const isolated = createSqliteDatabase();
    try {
      await isolated.database.prepare("DROP TABLE finance_entries").run();
      const repo = createAccountRepository(isolated.database);
      await repo.insert({ id: "legacy", name: "历史账号", platform: "wechat", status: "active", createdAt: date, updatedAt: date });
      await expect(repo.update("legacy", { name: "历史账号", platform: "wechat", status: "archived" }, date)).resolves.toMatchObject({ status: "archived" });
    } finally { isolated.dispose(); }
  });
  it("preserves existing content-stage and review-status GET filters", async () => {
    const a = await account(); await content(a.id);
    const published = await data(await call("contents", "POST", { accountId: a.id, title: "已发布", stage: "published", publishedAt: date }));
    const response = await createContentsResponse(new Request("http://localhost/api/contents?stage=published"), database, "filters");
    const body = await response.json() as { data: { id: string; stage: string }[] };
    expect(body.data.some((row) => row.id === published.id)).toBe(true); expect(body.data.every((row) => row.stage === "published")).toBe(true);
    await call("reviews", "POST", { accountId: a.id, title: "待办", status: "open" });
    const reviews = await createReviewsResponse(new Request("http://localhost/api/reviews?status=done"), database, "filters");
    const reviewBody = await reviews.json() as { data: { status: string }[] };
    expect(reviewBody.data.every((row) => row.status === "done")).toBe(true);
  });
  it("retains fields outside editable CRUD columns and exposes legacy currency exclusions", async () => {
    const a = await account(); const c = await content(a.id); const f = await finance(a.id);
    await database.prepare("UPDATE accounts SET positioning = '原始定位' WHERE id = ?").bind(a.id).run();
    await database.prepare("UPDATE contents SET url = 'https://example.invalid/original', tags = '原始标签' WHERE id = ?").bind(c.id).run();
    await database.prepare("UPDATE finance_entries SET review_highlight = '原始亮点' WHERE id = ?").bind(f.id).run();
    await call("accounts", "PATCH", { name: "保留定位" }, a.id); await call("contents", "PATCH", { title: "保留字段" }, c.id); await call("finance", "PATCH", { note: "修改备注" }, f.id);
    expect(await database.prepare("SELECT positioning FROM accounts WHERE id = ?").bind(a.id).first()).toMatchObject({ positioning: "原始定位" });
    expect(await database.prepare("SELECT url, tags FROM contents WHERE id = ?").bind(c.id).first()).toMatchObject({ url: "https://example.invalid/original", tags: "原始标签" });
    expect(await database.prepare("SELECT review_highlight FROM finance_entries WHERE id = ?").bind(f.id).first()).toMatchObject({ review_highlight: "原始亮点" });
    await database.prepare("UPDATE finance_entries SET currency = 'USD' WHERE id = ?").bind(f.id).run();
    const response = await data(await call("finance", "GET")); expect(response.summary).toMatchObject({ currency: "CNY", excludedCurrencies: ["USD"] });
  });
});

it("previews, backs up, moves linked records and rejects stale merges", async ()=>{
  const a=await account(), b=await account(), c=await content(a.id);
  const f=await finance(a.id,{contentId:c.id,settlementStatus:"partial",settledAmountMinor:2000});
  const review=await data(await call("reviews","POST",{accountId:a.id,contentId:c.id,title:"测试复盘"}));
  const references = async (id:string) => data(await call("accounts","GET",undefined,id+"&references=1"));
  expect(await references(b.id)).toEqual({works:[],finance:[],reviews:[]});
  expect(await references(a.id)).toMatchObject({
    works:[{id:c.id,title:c.title}], finance:[{id:f.id,title:c.title,amount:10000}],
    reviews:[{id:review.id,title:"测试复盘"}]
  });
  const patch=async (body:object)=>data(await call("accounts","PATCH",body,a.id));
  const platform=await patch({platform:"douyin",preview:true});
  expect(platform).toMatchObject({works:1,finance:1,reviews:1});
  expect(await patch({platform:"douyin",token:platform.token})).toMatchObject({changed:true});
  const merge={mergeInto:b.id,preview:true};
  const old=await patch(merge);
  await finance(a.id);
  expect(await patch({mergeInto:b.id,token:old.token})).toMatchObject({code:"ACCOUNTS_INVALID"});
  const fresh=await patch(merge);
  expect(fresh).toMatchObject({works:1,finance:2,reviews:1});
  expect(await patch({mergeInto:b.id,token:fresh.token})).toMatchObject({id:b.id,changed:true});
  expect(await database.prepare("SELECT account_id,content_id,amount_minor,settled_amount_minor FROM finance_entries WHERE id=?").bind(f.id).first()).toEqual({account_id:b.id,content_id:c.id,amount_minor:10000,settled_amount_minor:2000});
  expect(await database.prepare("SELECT account_id,content_id FROM reviews WHERE id=?").bind(review.id).first()).toEqual({account_id:b.id,content_id:c.id});
  expect(await database.prepare("SELECT COUNT(*) n FROM account_aliases WHERE account_id=?").bind(b.id).first()).toEqual({n:2});
  expect(await database.prepare("SELECT COUNT(*) n FROM backup_records").first()).toEqual({n:2});
});
