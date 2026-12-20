import { expect, it } from "vitest";
import { buildOverview } from "../../lib/application/overview";
const accounts = [{ id: "a", platform: "wechat", name: "本人" }, { id: "e", platform: "wechat", name: "外部供稿 · 待归属" }];
const contents = [{ id: "c", accountId: "a", title: "文章", stage: "published", publishedAt: "2026-08-01T00:00:00+08:00", plannedAt: null, contentType: "学习" }, { id: "e", accountId: "e", title: "供稿", stage: "published", publishedAt: "2026-10-01T00:00:00+08:00", plannedAt: null, contentType: "其他" }];
const entry = { id: "f", accountId: "a", contentId: "c", category: "other", note: "原始收入类型：合作约稿, 流量主广告；发生日期沿用作品发布时间", direction: "income", amountMinor: 10000, settledAmountMinor: 10000, settlementStatus: "settled", occurredAt: "2026-08-01T00:00:00+08:00", currency: "CNY" };
it("reconciles chart groups without splitting mixed-income amounts and fills calendar months", () => {
  const result = buildOverview({ accounts, contents, finance: [entry, { ...entry, id: "f2", amountMinor: 5000 }, { ...entry, id: "cancel", settlementStatus: "cancelled" }, { ...entry, id: "usd", currency: "USD" }], snapshots: [] }, { range: "all", platform: "all", accountId: "all" }, new Date("2026-10-28T00:00:00Z"));
  expect(result.monthly.map((m) => [m.month, m.amountMinor])).toEqual([["2026-08", 15000], ["2026-09", 0], ["2026-10", 0]]);
  expect(result.ranking).toMatchObject([{ contentId: "c", amountMinor: 15000 }]);
  expect(result.incomeTypes).toEqual([{ label: "合作约稿, 流量主广告", amountMinor: 15000 }]);
  expect(result.accountCount).toBe(1); expect(result.externalCount).toBe(1);
  expect(result.themes.reduce((s, x) => s + x.count, 0)).toBe(2);
});
it("preserves semicolon and newline composite income labels without truncation", () => {
  const result = buildOverview({ accounts, contents, finance: [{ ...entry, note: "原始收入类型：合作约稿；流量主广告\n带货佣金；发生日期沿用作品发布时间（原表未提供收入发生日期）" }], snapshots: [] }, { range: "all", platform: "all", accountId: "all" });
  expect(result.incomeTypes).toEqual([{ label: "合作约稿；流量主广告\n带货佣金", amountMinor: 10000 }]);
});
it("uses the same filters in all charts and never invents revenue association", () => {
  const result = buildOverview({ accounts, contents, finance: [{ ...entry, contentId: null }], snapshots: [] }, { range: "all", platform: "all", accountId: "a" }, new Date("2026-10-28T00:00:00Z"));
  expect(result.ranking).toEqual([]); expect(result.unlinkedIncomeMinor).toBe(10000); expect(result.themes).toEqual([{ label: "学习", count: 1 }]);
});
