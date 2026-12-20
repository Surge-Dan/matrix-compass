import { test, expect } from "@playwright/test";

const account = { id: "a", platform: "wechat", name: "测试公众号", status: "active" };
const contents = [{ id: "c", accountId: "a", title: "历史导入作品", stage: "published", publishedAt: "2024-08-17T00:00:00Z", plannedAt: null, contentType: "学习" }];
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path === "/api/bootstrap") data = { mode: "local", source: "local-d1", readOnly: false, needsOnboarding: false, counts: { accounts: 1, contents: 1 }, metrics: null, actions: [] };
    if (path === "/api/overview") data = { accounts: [account], contents, finance: [{ id: "f", accountId: "a", direction: "income", currency: "CNY", amountMinor: 10000, settledAmountMinor: 4000, settlementStatus: "partial", occurredAt: "2024-08-17T00:00:00Z" }], snapshots: [] };
    if (path === "/api/accounts") data = [account];
    if (path === "/api/contents") data = contents;
    if (path === "/api/finance") data = { entries: [], summary: { totalIncomeMinor: 0, totalExpenseMinor: 0, settledIncomeMinor: 0, pendingIncomeMinor: 0 } };
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data }) });
  });
  await page.goto("/", { waitUntil: "networkidle" });
});
test("historical imports produce interactive dashboard and real income summaries", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "经营总览" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "看板时间范围" })).toHaveValue("all");
  await expect(page.getByRole("button", { name: /收入合计/ })).toContainText("100.00");
  await expect(page.getByRole("button", { name: /待结算 ↗/ })).toContainText("60.00");
  await page.getByRole("combobox", { name: "看板时间范围" }).selectOption("7");
  await expect(page.getByRole("button", { name: /内容记录 ↗/ })).toContainText("0");
  await page.getByRole("combobox", { name: "看板时间范围" }).selectOption("all");
  await page.getByRole("button", { name: /内容记录 ↗/ }).click();
  await expect(page).toHaveURL(/#contents$/);
  await expect(page.getByRole("heading", { name: "发布记录", exact: true })).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "发布记录", exact: true })).toBeVisible();
});
test("all modules remain reachable on phone and layout does not overflow", async ({ page, isMobile }) => {
  if (isMobile) {
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "备份与安全", exact: true }).last().click();
  } else await page.getByRole("button", { name: "备份与安全", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "创建备份", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
});
