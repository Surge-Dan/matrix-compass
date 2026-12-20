import { describe, expect, it } from "vitest";
import { buildOverview } from "../../lib/application/overview";
import { validateMetricSnapshot } from "../../lib/domain/metrics";
import { assertSameOrigin } from "../../lib/http/same-origin";

const accounts = [{ id: "a", name: "账号", platform: "wechat", status: "active" }];
const contents = [
  { id: "c1", accountId: "a", title: "历史", stage: "published", publishedAt: "2024-08-16T16:00:00Z", plannedAt: null },
  { id: "c2", accountId: "a", title: "近期", stage: "published", publishedAt: "2026-10-25T16:30:00Z", plannedAt: null },
];
const finance = [
  { id: "f", accountId: "a", direction: "income", amountMinor: 10000, settledAmountMinor: 4000, settlementStatus: "partial", occurredAt: "2026-10-25T16:30:00Z", currency: "CNY" },
  { id: "cancel", accountId: "a", direction: "income", amountMinor: 99999, settledAmountMinor: 0, settlementStatus: "cancelled", occurredAt: "2026-10-25T16:30:00Z", currency: "CNY" },
];
describe("complete local overview", () => {
  it("shows imported historical data by default with actionable truthful aggregates", () => {
    const result = buildOverview({ accounts, contents, finance, snapshots: [] }, { range: "all", platform: "all", accountId: "all" }, new Date("2026-10-26T04:00:00Z"));
    expect(result.contentCount).toBe(2);
    expect(result.incomeMinor).toBe(10000);
    expect(result.settledMinor).toBe(4000);
    expect(result.pendingMinor).toBe(6000);
    expect(result.timeline.find((point) => point.date === "2024-08-17")?.published).toBe(1);
    expect(result.views).toBeNull();
  });
  it("filters records consistently using China dates and account/platform", () => {
    const result = buildOverview({ accounts, contents, finance, snapshots: [] }, { range: "7", platform: "wechat", accountId: "a" }, new Date("2026-10-26T04:00:00Z"));
    expect(result.contentCount).toBe(1);
    expect(result.timeline.at(-1)?.date).toBe("2026-10-26");
    expect(buildOverview({ accounts, contents, finance, snapshots: [] }, { range: "all", platform: "douyin", accountId: "all" }).contentCount).toBe(0);
  });
  it("uses the latest snapshot per content without double counting cumulative views", () => {
    const snapshots = [{ id: "s1", contentId: "c2", capturedAt: "2026-10-25T00:00:00Z", views: 100, likes: 2 }, { id: "s2", contentId: "c2", capturedAt: "2026-10-26T00:00:00Z", views: 150, likes: 3 }];
    expect(buildOverview({ accounts, contents, finance, snapshots }, { range: "all", platform: "all", accountId: "all" }).views).toBe(150);
  });
  it("never mixes foreign-currency receipts into RMB totals", () => {
    const result = buildOverview({ accounts, contents, finance: [...finance, { ...finance[0], id: "usd", currency: "USD" }], snapshots: [] }, { range: "all", platform: "all", accountId: "all" });
    expect(result.incomeMinor).toBe(10000);
    expect(result.excludedCurrencyCount).toBe(1);
  });
  it("keeps empty calendar days in the publication trajectory", () => {
    const result = buildOverview({ accounts, contents: [{ ...contents[0], publishedAt: "2026-10-24T00:00:00Z" }, { ...contents[1], publishedAt: "2026-10-26T00:00:00Z" }], finance: [], snapshots: [] }, { range: "all", platform: "all", accountId: "all" }, new Date("2026-10-26T04:00:00Z"));
    expect(result.timeline).toContainEqual({ date: "2026-10-25", published: 0 });
  });
});
describe("safe manual performance snapshots", () => {
  it("preserves unknown values instead of fabricating zero", () => {
    expect(validateMetricSnapshot({ contentId: "c", capturedAt: "2026-10-26T08:00:00+08:00", views: 0 })).toMatchObject({ contentId: "c", views: 0, likes: null });
  });
  it("rejects negatives, fractional counts and impossible dates", () => {
    expect(() => validateMetricSnapshot({ contentId: "c", capturedAt: "2026-02-30T00:00:00Z", views: 1 })).toThrow();
    expect(() => validateMetricSnapshot({ contentId: "c", capturedAt: "2026-10-26T00:00:00Z", likes: -1 })).toThrow();
    expect(() => validateMetricSnapshot({ contentId: "c", capturedAt: "2026-10-26T00:00:00Z", views: 1.5 })).toThrow();
  });
});
it("rejects cross-site writes while allowing same-origin local requests", () => {
  expect(() => assertSameOrigin(new Request("http://localhost:3000/api/metrics", { headers: { origin: "https://evil.example" } }))).toThrow();
  expect(() => assertSameOrigin(new Request("http://localhost:3000/api/metrics", { headers: { origin: "http://localhost:3000" } }))).not.toThrow();
});
