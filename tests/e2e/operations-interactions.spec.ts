import { expect, test, type Page, type Route } from "@playwright/test";

const respond = (route: Route, data: unknown, status = 200) => route.fulfill({
  status,
  contentType: "application/json",
  body: JSON.stringify({ data, meta: { requestId: "mc-interaction-test" } }),
});

test.use({ timezoneId: "Asia/Shanghai" });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/api/bootstrap") return respond(route, {
      mode: "local", source: "local-d1", readOnly: false, needsOnboarding: true,
      counts: { accounts: 0, contents: 0 }, metrics: null,
      actions: ["connect-feishu", "import-file", "create-manually"],
    });
    if (endpoint === "/api/accounts") return respond(route, [{ id: "account-test", platform: "wechat", name: "测试账号", status: "active" }]);
    if (endpoint === "/api/imports/preview") return respond(route, { target: "contents", totalRows: 1, valid: [{ title: "测试内容" }], errors: [] });
    if (endpoint === "/api/imports/commit") return respond(route, { batchId: "batch-test", status: "committed", totalRows: 1, successRows: 1, failedRows: 0 });
    return respond(route, []);
  });
  await page.goto("/", { waitUntil: "networkidle" });
});

async function openImport(page: Page) {
  await page.getByRole("button", { name: /导入 Excel \/ CSV/ }).click();
  await page.getByLabel("CSV 内容").fill("平台,账号,内容主题,发布时间\n公众号,测试账号,测试作品,2026-08-08");
  await page.getByRole("button", { name: "预览数据", exact: true }).click();
  await expect(page.getByText("可写入 1", { exact: true })).toBeVisible();
}

test("editing pasted data invalidates the previous preview", async ({ page }) => {
  await openImport(page);
  await page.getByRole("textbox", { name: "CSV 内容", exact: true }).fill("平台,账号,内容主题,发布日期\n公众号,测试账号,已修改,2026-10-08");
  await expect(page.getByRole("button", { name: "确认写入", exact: true })).toHaveCount(0);
});

test("successful import requires a new preview before another write", async ({ page }) => {
  await openImport(page);
  await page.getByRole("button", { name: "确认写入", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已写入 1 行");
  await expect(page.getByRole("button", { name: "确认写入", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "回滚本批次", exact: true })).toBeVisible();
});

test("invalid previews cannot be committed", async ({ page }) => {
  await page.route("**/api/imports/preview", (route) => respond(route, { target: "contents", totalRows: 1, valid: [], errors: [{ row: 2, message: "平台无效。" }] }));
  await page.getByRole("button", { name: /导入 Excel \/ CSV/ }).click();
  await page.getByLabel("CSV 内容").fill("平台,账号,内容主题,发布时间\n公众号,测试账号,测试作品,2026-08-08");
  await page.getByRole("button", { name: "预览数据", exact: true }).click();
  await expect(page.getByText("可写入 0", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "确认写入", exact: true })).toBeDisabled();
});

test("an import in progress prevents duplicate submission", async ({ page }) => {
  let release!: () => void;
  const responseGate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/imports/commit", async (route) => {
    await responseGate;
    await respond(route, { batchId: "batch-test", status: "committed", totalRows: 1, successRows: 1, failedRows: 0 });
  });
  await openImport(page);
  await page.getByRole("button", { name: "确认写入", exact: true }).click();
  try {
    await expect(page.getByRole("button", { name: /确认写入|正在写入/ })).toBeDisabled();
    await expect(page.getByRole("textbox", { name: "CSV 内容", exact: true })).toBeDisabled();
  } finally { release(); }
});

test("network failures have Chinese recovery guidance", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop account navigation");
  await page.route("**/api/accounts", (route) => route.abort("failed"));
  await page.getByRole("button", { name: "账号与选题", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("本地服务");
  await expect(page.getByRole("alert")).not.toContainText(/Failed to fetch|Load failed/);
});

test("content history and calendar show local publication dates", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop content navigation");
  await page.route("**/api/contents", (route) => respond(route, [{
    id: "content-test", accountId: "account-test", title: "午夜发布测试", stage: "published",
    plannedAt: null, publishedAt: "2026-10-07T16:30:00.000Z",
  }]));
  await page.getByRole("button", { name: "发布记录", exact: true }).click();
  await expect(page.locator(".cw-record").filter({ hasText: "午夜发布测试" })).toContainText("2026-10-08 00:30");
  await page.getByRole("button", { name: "发布排期", exact: true }).click();
  await page.getByRole("button",{name:"日历月份"}).click();
  const picker = page.getByRole("group",{name:"选择月份"});
  const delta = 2026 - parseInt(await picker.locator("strong").innerText());
  for(let i=0;i<Math.abs(delta);i++) await picker.getByRole("button",{name:delta>0?"下一年":"上一年"}).click();
  await picker.getByRole("button",{name:"10月",exact:true}).click();
  await expect(page.locator(".cw-calendar")).toContainText("2026-10-08");
});

test("review status labels follow the stored lifecycle", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop review navigation");
  await page.route("**/api/reviews", (route) => respond(route, [
    { id: "review-done", title: "已完成复盘", status: "done", nextAction: null },
    { id: "review-progress", title: "正在推进复盘", status: "in-progress", nextAction: null },
  ]));
  await page.getByRole("button", { name: "复盘实验", exact: true }).click();
  await expect(page.locator(".cw-record").filter({ hasText: "已完成复盘" })).toContainText("已完成");
  await expect(page.locator(".cw-record").filter({ hasText: "正在推进复盘" })).toContainText("跟进中");
  await expect(page.locator(".cw-record").filter({ hasText: "正在推进复盘" })).not.toContainText("in-progress");
});

test("account load failure does not hide existing reviews", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop review navigation");
  await page.route("**/api/accounts", (route) => respond(route, { code: "DATABASE_UNAVAILABLE", message: "暂时无法读取账号。" }, 503));
  await page.route("**/api/reviews", (route) => respond(route, [{ id: "review-test", title: "保留的历史复盘", status: "open", nextAction: null }]));
  await page.getByRole("button", { name: "复盘实验", exact: true }).click();
  await expect(page.getByText("保留的历史复盘", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert").first()).toContainText("暂时无法读取账号。");
});

test("income dates retain the user's selected local day", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop income navigation");
  await page.route("**/api/finance", (route) => respond(route, {
    entries: [{ id: "finance-test", direction: "income", category: "brand-deal", amountMinor: 12500, settlementStatus: "pending", occurredAt: "2026-10-07T16:00:00.000Z" }],
    summary: { totalIncomeMinor: 12500, totalExpenseMinor: 0, settledIncomeMinor: 0, pendingIncomeMinor: 12500 },
  }));
  await page.getByRole("button", { name: "收入管理", exact: true }).click();
  await expect(page.locator(".cw-record")).toContainText("2026-10-08");
});

test("multiple imports keep a rollback entry for every completed batch", async ({ page }) => {
  let sequence = 0;
  await page.route("**/api/imports/commit", (route) => respond(route, { batchId: `batch-${++sequence}`, status: "committed", totalRows: 1, successRows: 1, failedRows: 0 }));
  await openImport(page);
  await page.getByRole("button", { name: "确认写入", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已写入 1 行");
  await page.getByLabel("CSV 内容").fill("平台,账号,内容主题,发布时间\n公众号,测试账号,测试作品,2026-08-08");
  await page.getByRole("button", { name: "预览数据", exact: true }).click();
  await page.getByRole("button", { name: "确认写入", exact: true }).click();
  await expect(page.getByRole("button", { name: "回滚本批次", exact: true })).toHaveCount(2);
});

test("returning to overview refreshes newly saved account counts", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop overview navigation");
  let created = false;
  await page.route("**/api/accounts", (route) => {
    if (route.request().method() === "POST") created = true;
    const account = { id: "new-account", platform: "wechat", name: "新账号", status: "active" };
    return respond(route, route.request().method() === "POST" ? account : (created ? [account] : []));
  });
  await page.route("**/api/bootstrap", (route) => respond(route, {
    mode: "local", source: "local-d1", readOnly: false, needsOnboarding: !created,
    counts: { accounts: created ? 1 : 0, contents: 0 }, metrics: null,
    actions: ["connect-feishu", "import-file", "create-manually"],
  }));
  await page.route("**/api/overview", (route) => respond(route, { accounts: created ? [{ id: "new-account", platform: "wechat", name: "新账号", status: "active" }] : [], contents: [], finance: [], snapshots: [] }));
  await page.getByRole("button", { name: /手动创建第一条记录/ }).click();
  await page.getByRole("button", { name: "新增账号", exact: true }).click();
  await page.getByRole("textbox", { name: "账号名称", exact: true }).fill("新账号");
  await page.getByRole("button", { name: "创建记录", exact: true }).click();
  await expect(page.locator(".cw-record").filter({ hasText: "新账号" })).toBeVisible();
  await page.getByRole("button", { name: "经营总览", exact: true }).click();
  await expect(page.getByRole("button", { name: /账号与选题 ↗/ }).locator("strong")).toHaveText("1");
});

test("import preview separates skipped rows from errors and explains unimplemented connections", async ({ page }) => {
  await page.route("**/api/imports/preview", (route) => respond(route, {
    target: "finance", totalRows: 4, valid: [{ amountMinor: 20000 }],
    skipped: [{ row: 3, message: "发布记录未填写收支信息" }, { row: 4, message: "空白占位行（仅含序号）" }],
    errors: [{ row: 5, message: "收入金额未填写，请补充后再导入。" }],
  }));
  await page.getByRole("button", { name: /导入 Excel \/ CSV/ }).click();
  await page.getByRole("combobox", { name: "导入目标", exact: true }).selectOption("finance");
  await page.getByLabel("CSV 内容").fill("平台,账号,内容主题,发布时间\n公众号,测试账号,测试作品,2026-08-08");
  await page.getByRole("button", { name: "预览数据", exact: true }).click();
  await expect(page.locator(".import-preview-totals")).toContainText("跳过 2");
  await expect(page.locator(".import-preview-totals")).toContainText("待修正 1");
  await expect(page.getByText("官方同步 · 尚未实现", { exact: true })).toHaveCount(2);
  await page.getByText("查看抖音接入条件", { exact: true }).click();
  await expect(page.getByRole("link", { name: "打开官方接口文档 ↗", exact: true })).toHaveAttribute("href", "https://open.douyin.com/platform/resource/docs/accession-guide/type-and-permission");
});
