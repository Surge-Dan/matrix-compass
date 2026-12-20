import { test, expect } from "@playwright/test";
test.use({ timezoneId: "UTC" });
const account = { id: "a", name: "测试账号", platform: "wechat", status: "active" };
const contents = [{ id: "c", accountId: "a", title: "验收作品", contentType: "学习", stage: "published", publishedAt: "2026-10-01T00:00:00+08:00", plannedAt: null }];
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path === "/api/bootstrap") data = { mode: "local", source: "local-d1", readOnly: false, needsOnboarding: false, counts: { accounts: 1, contents: 1 }, metrics: null, actions: [] };
    if (path === "/api/overview") data = { accounts: [account], contents, finance: [{ id: "f", accountId: "a", contentId: "c", direction: "income", currency: "CNY", category: "brand-deal", amountMinor: 10000, settledAmountMinor: 10000, settlementStatus: "settled", occurredAt: contents[0].publishedAt }], snapshots: [] };
    if (path === "/api/accounts") data = [account]; if (path === "/api/contents") data = contents;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data }) });
  });
  await page.goto("/#overview", { waitUntil: "networkidle" });
});
test("six charts are readable, theme-aware and linked to dated records", async ({ page }) => {
  for (const name of ["发布热力日历", "月度收入与累计", "平台收入分布", "内容主题构成", "收入类型构成", "作品收入排行"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /已结算 ↗/ })).toContainText("100.00");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
  await page.evaluate(() => document.documentElement.dataset.theme = "dark");
  await expect(page.locator(".dc-month-bar")).toBeVisible();
  await page.getByRole("button", { name: "2026-10-01 发布 1 篇", exact: true }).click();
  await expect(page.getByLabel("发布日期", { exact: true })).toHaveValue("2026-10-01");
  await expect(page.getByRole("button", { name: "查看内容 验收作品", exact: true })).toBeVisible();
});
test("rankings open the underlying work and range filters update the charts", async ({ page }) => {
  await page.getByRole("combobox", { name: "看板时间范围" }).selectOption("7");
  await expect(page.getByRole("button", { name: /收入合计 ↗/ })).toContainText("0.00");
  await page.getByRole("combobox", { name: "看板时间范围" }).selectOption("all");
  await page.locator(".dc-ranking button").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("内容标题", { exact: true })).toHaveValue("验收作品");
});
