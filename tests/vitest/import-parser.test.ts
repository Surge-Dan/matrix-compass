import { describe, expect, it } from "vitest";
import { parseCsvRows, mapImportRows, type ImportTarget } from "../../lib/imports/parser";

describe("import parser", () => {
  it("parses quoted UTF-8 CSV cells without losing commas or newlines", () => {
    expect(parseCsvRows('平台,账号,标题\n公众号,Daniel,"一句话,含逗号"\n公众号,Daniel,"多行\n标题"')).toEqual([
      { 平台: "公众号", 账号: "Daniel", 标题: "一句话,含逗号" },
      { 平台: "公众号", 账号: "Daniel", 标题: "多行\n标题" },
    ]);
  });

  it("maps common Feishu headers to content fields and reports row errors", () => {
    const result = mapImportRows([
      { 平台: "公众号", 账号: "Daniel", 内容主题: "AI 产品复盘", 发布日期: "2026-08-08", 发布类型: "学习" },
      { 平台: "不存在", 账号: "", 内容主题: "", 发布日期: "not-a-date", 发布类型: "" },
    ], "contents" satisfies ImportTarget);
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0]).toMatchObject({ title: "AI 产品复盘", platform: "wechat", stage: "scheduled" });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3);
  });

  it("accepts the documented English import headers used by spreadsheets", () => {
    const result = mapImportRows([
      { platform: "wechat", account: "Daniel", title: "English header", date: "2026-08-08" },
    ], "contents");
    expect(result.errors).toEqual([]);
    expect(result.valid[0]).toMatchObject({ title: "English header", platform: "wechat", accountName: "Daniel" });
  });

  it("accepts Feishu Excel date serials and keeps actual publication dates", () => {
    const result = mapImportRows([{ 平台: "公众号", 账号: "样例账号", 内容主题: "样例作品", 发布时间: "45521", 发布类型: "工作" }], "contents");
    expect(result.errors).toEqual([]);
    expect(result.valid[0]).toMatchObject({ stage: "published", contentType: "工作", plannedAt: null, publishedAt: "2024-08-16T16:00:00.000Z" });
  });

  it("normalizes slash dates and date-time text without relaxing invalid-date checks", () => {
    const result = mapImportRows([
      { 平台: "公众号", 账号: "样例账号", 标题: "斜线日期", 发布时间: "2026/10/24 09:30" },
      { 平台: "公众号", 账号: "样例账号", 标题: "无效日期", 发布时间: "2026/02/30" },
    ], "contents");
    expect(result.valid[0]).toMatchObject({ publishedAt: "2026-10-24T01:30:00.000Z" });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3);
  });

  it("skips sequence-only placeholders and non-financial publication rows", () => {
    const result = mapImportRows([
      { 发布序号: "1" },
      { 平台: "公众号", 账号: "样例账号", 标题: "没有收入的作品", 发布时间: "2026-10-24" },
      { 平台: "公众号", 账号: "样例账号", 发布时间: "2026-10-24", 收入类型: "合作约稿", 收入金额: "" },
    ], "finance");
    expect(result.valid).toHaveLength(0);
    expect(result.skipped.map((item) => item.row)).toEqual([2, 3]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ row: 4, field: "收入金额" });
    expect(result.errors[0].message).toContain("未填写");
  });

  it("maps Chinese finance fields and preserves combined categories without splitting money", () => {
    const result = mapImportRows([
      { 平台: "公众号", 账号: "样例账号", 发布时间: "45521", 收入类型: "流量主广告", 收入金额: "200", 结算状态: "已结算" },
      { 平台: "小红书", 账号: "样例账号", 发布时间: "2026/10/24", 收入类型: "合作约稿, 带货佣金", 收入金额: "150", 结算状态: "待结算" },
    ], "finance");
    expect(result.errors).toEqual([]);
    expect(result.valid[0]).toMatchObject({ category: "platform-share", amountMinor: 20000, settlementStatus: "settled", settledAmountMinor: 20000, occurredAt: "2024-08-16T16:00:00.000Z" });
    expect(result.valid[1]).toMatchObject({ category: "other", amountMinor: 15000, settlementStatus: "pending", settledAmountMinor: 0, note: expect.stringContaining("原始收入类型：合作约稿, 带货佣金") });
    expect(result.valid).toHaveLength(2);
  });

  it("keeps named works without accounts in a clearly unassigned bookkeeping container", () => {
    const result = mapImportRows([{ 平台: "公众号", 账号: "", 内容主题: "缺少账号", 发布时间: "2026-10-24" }], "contents");
    expect(result.valid[0]).toMatchObject({ accountName: "外部供稿 · 待归属" });
    expect(result.errors).toEqual([]);
  });

  it("maps draft status to the real content lifecycle instead of an invalid stage", () => {
    const result = mapImportRows([{ platform: "wechat", account: "Example", title: "Draft", date: "2026-10-24", status: "草稿" }], "contents");
    expect(result.errors).toEqual([]);
    expect(result.valid[0].stage).toBe("idea");
  });

  it("does not roll an impossible financial date into the next month", () => {
    const result = mapImportRows([{ 平台: "公众号", 账号: "样例账号", 收入类型: "合作约稿", 收入金额: "100", 发生日期: "2026/02/30" }], "finance");
    expect(result.valid).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("日期");
  });
});
