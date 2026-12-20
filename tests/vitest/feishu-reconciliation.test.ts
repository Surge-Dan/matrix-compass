import { expect, it } from "vitest";
import { createSqliteDatabase } from "../helpers/sqlite";
import { mapImportRows } from "../../lib/imports/parser";
import { planReconciliation } from "../../lib/imports/reconcile";
import { createReconcileResponse } from "../../app/api/imports/reconcile/route";

it("keeps external contributions with known income when the platform account is absent", () => {
  const result = mapImportRows([{ 平台: "公众号", 账号: "", 内容主题: "外部供稿", 发布时间: "2026-10-18", 发布序号: "224", 收入金额: "400", 结算状态: "已结算" }], "contents");
  expect(result.errors).toEqual([]);
  expect(result.valid[0]).toMatchObject({ accountName: "外部供稿 · 待归属", sourceRowId: "224" });
});

it("keeps missing amounts as pending and preserves the raw source in the batch", async () => {
  const { database, dispose } = createSqliteDatabase();
  try {
    const raw = { 平台: "公众号", 账号: "测试", 内容主题: "推广", 发布时间: "2026-10-18", 发布序号: "160", 收入类型: "合作约稿", 复盘: "发代金券，金额未知" };
    const plan = await planReconciliation(database, [raw], "source.xlsx");
    expect(plan.receipt).toMatchObject({ newContents: 1, newFinance: 0, newReviews: 1, sourceIncomeMinor: 0, pending: [{ sourceId: "160" }] });
    await database.batch(plan.statements);
    const batch = await database.prepare("SELECT error_summary FROM import_batches").first<{ error_summary: string }>();
    expect(JSON.parse(batch!.error_summary).rawRows).toEqual([raw]);
  } finally { dispose(); }
});

it("refuses duplicate source ids atomically instead of merging different works", async () => {
  const { database, dispose } = createSqliteDatabase();
  try {
    const raw = { 平台: "公众号", 账号: "测试", 内容主题: "A", 发布时间: "2026-10-18", 发布序号: "1" };
    const plan = await planReconciliation(database, [raw, { ...raw, 内容主题: "B" }], "s.xlsx");
    expect(plan.receipt.conflicts).toHaveLength(1); expect(plan.statements).toEqual([]);
    expect(await database.prepare("SELECT COUNT(*) n FROM contents").first()).toEqual({ n: 0 });
  } finally { dispose(); }
});

it("retains legacy file provenance even when an older importer stored source=manual", async () => {
  const { database, dispose } = createSqliteDatabase();
  const raw = { 平台: "公众号", 账号: "测试", 内容主题: "A", 发布时间: "2026-10-18", 发布序号: "1", 收入金额: "10", 结算状态: "已结算" };
  try {
    const first = await planReconciliation(database, [raw], "s.xlsx"); await database.batch(first.statements);
    await database.prepare("DELETE FROM imported_row_keys").run();
    await database.prepare("UPDATE contents SET source='manual'").run(); await database.prepare("UPDATE finance_entries SET source='manual', content_id=NULL").run();
    expect((await planReconciliation(database, [raw], "s.xlsx")).receipt).toMatchObject({ newContents: 0, matchedContents: 1, newFinance: 0, linkedFinance: 1, conflicts: [] });
  } finally { dispose(); }
});

it("requires a fresh state-sensitive preview token and rejects cross-site reconciliation", async () => {
  const { database, dispose } = createSqliteDatabase();
  function request(action: string, token = "", origin = "http://127.0.0.1:3000") {
    const form = new FormData(); form.set("file", new File(["平台,账号,内容主题,发布时间,发布序号\n公众号,测试,A,2026-10-18,1"], "s.csv")); form.set("action", action); form.set("token", token);
    return new Request("http://127.0.0.1:3000/api/imports/reconcile", { method: "POST", body: form, headers: { origin } });
  }
  try {
    expect((await createReconcileResponse(request("commit"), database)).status).toBe(400);
    expect((await createReconcileResponse(request("preview", "", "https://evil.example"), database)).status).toBe(400);
    const preview = await (await createReconcileResponse(request("preview"), database)).json() as { data: { token: string } };
    expect((await createReconcileResponse(request("commit", preview.data.token), database)).status).toBe(201);
    expect((await createReconcileResponse(request("commit", preview.data.token), database)).status).toBe(400);
    expect(await database.prepare("SELECT COUNT(*) n FROM contents").first()).toEqual({ n: 1 });
  } finally { dispose(); }
});

it.each(["content", "finance", "account"])("refuses edited legacy %s records without creating duplicates", async (kind) => {
  const { database, dispose } = createSqliteDatabase();
  const raw = { 平台: "公众号", 账号: "测试", 内容主题: "A", 发布时间: "2026-10-18", 发布序号: "1", 收入金额: "10", 结算状态: "已结算" };
  try {
    const first = await planReconciliation(database, [raw], "s.xlsx"); await database.batch(first.statements);
    await database.prepare("DELETE FROM imported_row_keys").run();
    if (kind === "content") await database.prepare("UPDATE contents SET title='手工改名'").run();
    else if (kind === "account") {
      await database.prepare("UPDATE accounts SET name='本人重新命名'").run();
      // Simulate a pre-v7 rename with no verified alias.
      await database.prepare("DELETE FROM account_aliases").run();
    }
    else await database.prepare("UPDATE finance_entries SET amount_minor=2000,settled_amount_minor=2000").run();
    const plan = await planReconciliation(database, [raw], "s.xlsx");
    expect(plan.receipt.conflicts.length).toBeGreaterThan(0); expect(plan.statements).toEqual([]);
  } finally { dispose(); }
});

it("rejects concurrent edits inside the write batch rather than accepting a stale receipt", async () => {
  const { database, dispose } = createSqliteDatabase();
  const raw = { 平台: "公众号", 账号: "测试", 内容主题: "A", 发布时间: "2026-10-18", 发布序号: "1", 收入金额: "10", 结算状态: "已结算" };
  try {
    const first = await planReconciliation(database, [raw], "s.xlsx"); await database.batch(first.statements);
    await database.prepare("UPDATE finance_entries SET content_id=NULL").run();
    const plan = await planReconciliation(database, [raw], "s.xlsx");
    await database.prepare("UPDATE finance_entries SET amount_minor=2000,settled_amount_minor=2000").run();
    await expect(database.batch(plan.statements)).rejects.toThrow();
    expect(await database.prepare("SELECT content_id,amount_minor FROM finance_entries").first()).toEqual({ content_id: null, amount_minor: 2000 });
    expect(await database.prepare("SELECT COUNT(*) n FROM import_batches").first()).toEqual({ n: 1 });
  } finally { dispose(); }
});

it("reconciles a workbook incrementally, links its income and preserves reviews without overwriting edits", async () => {
  const { planReconciliation } = await import("../../lib/imports/reconcile");
  const { database, dispose } = createSqliteDatabase();
  const rows = [{ 平台: "公众号", 账号: "", 内容主题: "外部供稿", 发布时间: "2026-10-18", 发布序号: "224", 收入类型: "合作约稿", 收入金额: "400", 结算状态: "已结算", 复盘: "原始复盘" }];
  try {
    const plan = await planReconciliation(database, rows, "source.xlsx");
    expect(plan.receipt).toMatchObject({ sourceContents: 1, newContents: 1, newFinance: 1, newReviews: 1, sourceIncomeMinor: 40000, conflicts: [] });
    await database.batch(plan.statements);
    const content = await database.prepare("SELECT id FROM contents").first<{ id: string }>();
    expect(await database.prepare("SELECT content_id,amount_minor FROM finance_entries").first()).toEqual({ content_id: content!.id, amount_minor: 40000 });
    await database.prepare("UPDATE reviews SET evidence='本人修改' WHERE content_id=?").bind(content!.id).run();
    const repeat = await planReconciliation(database, rows, "source.xlsx");
    expect(repeat.receipt).toMatchObject({ newContents: 0, newFinance: 0, newReviews: 0, conflicts: [] });
    await database.batch(repeat.statements);
    expect(await database.prepare("SELECT evidence FROM reviews").first()).toEqual({ evidence: "本人修改" });
  } finally { dispose(); }
});

it("matches both historical and current names after platform correction",async()=>{
  const {database,dispose}=createSqliteDatabase();
  try {
    const raw={平台:"公众号",账号:"旧名字",内容主题:"作品",发布时间:"2026-10-18",发布序号:"1",收入金额:"10",结算状态:"已结算"};
    await database.batch((await planReconciliation(database,[raw],"a.csv")).statements);
    await database.prepare("UPDATE accounts SET platform='douyin',name='新名字'").run();
    for(const row of [raw,{...raw,平台:"抖音",账号:"新名字"}]){
      const plan=await planReconciliation(database,[row],"b.csv");
      expect(plan.receipt).toMatchObject({newContents:0,newFinance:0,matchedContents:1,matchedFinance:1,conflicts:[]});
    }
  } finally {dispose();}
});
