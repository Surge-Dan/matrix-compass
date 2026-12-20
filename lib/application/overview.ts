import { UNASSIGNED_ACCOUNT_NAME } from "../imports/attribution";
export interface OverviewAccount { id: string; name: string; platform: string; status?: string }
export interface OverviewContent { id: string; accountId: string; title: string; stage: string; publishedAt: string | null; plannedAt: string | null; contentType?: string | null }
export interface OverviewFinance { id: string; accountId: string; direction: string; amountMinor: number; settledAmountMinor: number; settlementStatus: string; occurredAt: string; currency: string; expectedSettlementAt?: string | null; category?: string; note?: string | null; contentId?: string | null }
export interface OverviewSnapshot { id: string; contentId: string; capturedAt: string; views?: number | null; likes?: number | null; comments?: number | null; saves?: number | null; shares?: number | null }
export interface OverviewSource { accounts: OverviewAccount[]; contents: OverviewContent[]; finance: OverviewFinance[]; snapshots: OverviewSnapshot[] }
export interface OverviewFilters { range: "all" | "7" | "30" | "90"; platform: string; accountId: string; scope?: "all" | "owned" | "external" }
export const chinaDate = (value: string | Date) => new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);

export function buildOverview(source: OverviewSource, filters: OverviewFilters, now = new Date()) {
  const today = chinaDate(now);
  const start = filters.range === "all" ? null : chinaDate(new Date(now.getTime() - (Number(filters.range) - 1) * 86400000));
  const inRange = (value: string | null) => Boolean(value && (!start || chinaDate(value) >= start) && chinaDate(value) <= today);
  const accounts = source.accounts.filter((account) => (filters.platform === "all" || account.platform === filters.platform) && (filters.accountId === "all" || account.id === filters.accountId) && (filters.scope === "owned" ? account.name !== UNASSIGNED_ACCOUNT_NAME : filters.scope === "external" ? account.name === UNASSIGNED_ACCOUNT_NAME : true));
  const accountIds = new Set(accounts.map((account) => account.id));
  const contents = source.contents.filter((content) => accountIds.has(content.accountId) && (filters.range === "all" || inRange(content.publishedAt ?? content.plannedAt)));
  const published = contents.filter((content) => ["published", "reviewed", "archived"].includes(content.stage) && inRange(content.publishedAt));
  const financial = source.finance.filter((entry) => accountIds.has(entry.accountId) && (filters.range === "all" || inRange(entry.occurredAt)) && entry.settlementStatus !== "cancelled");
  const cny = financial.filter((entry) => entry.currency === "CNY");
  const income = cny.filter((entry) => entry.direction === "income");
  const expense = cny.filter((entry) => entry.direction === "expense");
  const sum = <T,>(rows: T[], value: (row: T) => number) => rows.reduce((result, row) => result + value(row), 0);
  const contentIds = new Set(contents.map((content) => content.id));
  const latest = new Map<string, OverviewSnapshot>();
  for (const snapshot of source.snapshots) {
    if (!contentIds.has(snapshot.contentId) || !inRange(snapshot.capturedAt)) continue;
    const previous = latest.get(snapshot.contentId);
    if (!previous || snapshot.capturedAt > previous.capturedAt) latest.set(snapshot.contentId, snapshot);
  }
  const knownViews = [...latest.values()].filter((snapshot) => snapshot.views !== null && snapshot.views !== undefined);
  const counts = new Map<string, number>();
  for (const content of published) { const date = chinaDate(content.publishedAt!); counts.set(date, (counts.get(date) ?? 0) + 1); }
  const firstDate = [...counts.keys()].sort()[0];
  const timelineStart = start ?? firstDate;
  const days = timelineStart ? Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${timelineStart}T00:00:00Z`)) / 86400000) + 1 : 0;
  const timeline = timelineStart ? Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.parse(`${timelineStart}T00:00:00Z`) + index * 86400000).toISOString().slice(0, 10);
    return { date, published: counts.get(date) ?? 0 };
  }) : [];
  const groups = <T,>(items: T[], key: (item: T) => string, value: (item: T) => number) => {
    const map = new Map<string, number>(); for (const item of items) { const name = key(item); map.set(name, (map.get(name) ?? 0) + value(item)); }
    return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const monthTotals = new Map(groups(income, (e) => chinaDate(e.occurredAt).slice(0, 7), (e) => e.amountMinor));
  const firstMonth = start?.slice(0, 7) ?? [...monthTotals.keys()].sort()[0];
  const monthly: { month: string; amountMinor: number; cumulativeMinor: number }[] = [];
  if (firstMonth) {
    let date = new Date(`${firstMonth}-01T00:00:00Z`); let cumulativeMinor = 0;
    while (date.toISOString().slice(0, 7) <= today.slice(0, 7) && monthly.length < 1200) {
      const month = date.toISOString().slice(0, 7); const amountMinor = monthTotals.get(month) ?? 0; cumulativeMinor += amountMinor;
      monthly.push({ month, amountMinor, cumulativeMinor }); date = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    }
  }
  const categories: Record<string, string> = { "brand-deal": "合作约稿", "platform-share": "平台分成", affiliate: "带货佣金", course: "课程", equipment: "设备", other: "其他" };
  const contentMap = new Map(source.contents.map((c) => [c.id, c])); const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const linked = income.filter((e) => e.contentId && contentMap.get(e.contentId)?.accountId === e.accountId);
  const ranking = groups(linked, (e) => e.contentId!, (e) => e.amountMinor).map(([contentId, amountMinor]) => ({ contentId, title: contentMap.get(contentId)!.title, amountMinor }));
  return {
    accountCount: accounts.filter((a) => a.name !== UNASSIGNED_ACCOUNT_NAME).length, externalCount: contents.filter((c) => accountMap.get(c.accountId)?.name === UNASSIGNED_ACCOUNT_NAME).length, contentCount: contents.length, publishedCount: published.length,
    monthly, ranking, unlinkedIncomeMinor: sum(income, (e) => e.amountMinor) - sum(linked, (e) => e.amountMinor),
    themes: groups(contents, (c) => c.contentType || "未分类", () => 1).map(([label, count]) => ({ label, count })),
    platformIncome: groups(income, (e) => accountMap.get(e.accountId)?.platform || "未归属", (e) => e.amountMinor).map(([platform, amountMinor]) => ({ platform, amountMinor })),
    incomeTypes: groups(income, (e) => e.note?.match(/原始收入类型：([\s\S]*?)(?:；发生日期沿用作品发布时间|$)/)?.[1]?.trim() || categories[e.category || "other"] || "其他", (e) => e.amountMinor).map(([label, amountMinor]) => ({ label, amountMinor })),
    hasPublicationDateFallback: income.some((e) => e.note?.includes("发生日期沿用作品发布时间")),
    incomeMinor: sum(income, (entry) => entry.amountMinor), expenseMinor: sum(expense, (entry) => entry.amountMinor),
    settledMinor: sum(income, (entry) => entry.settledAmountMinor), pendingMinor: sum(income, (entry) => entry.amountMinor - entry.settledAmountMinor),
    financeCount: cny.length, excludedCurrencyCount: financial.length - cny.length,
    views: knownViews.length ? sum(knownViews, (snapshot) => snapshot.views!) : null, snapshotCount: latest.size,
    timeline, platforms: [...new Set(accounts.map((account) => account.platform))].map((platform) => ({ platform, count: contents.filter((content) => accounts.find((account) => account.id === content.accountId)?.platform === platform).length })),
    recent: [...contents].sort((a, b) => (b.publishedAt ?? b.plannedAt ?? "").localeCompare(a.publishedAt ?? a.plannedAt ?? "")).slice(0, 5),
  };
}
