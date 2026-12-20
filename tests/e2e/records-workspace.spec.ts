import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

// Isolated browser shell: real workspace components, intercepted APIs, no user DB or worker startup.
let harnessScript = ""; let harnessStyles = "";
test.beforeAll(async () => {
  const bundle = await build({
    stdin: { contents: `import React, {useState} from 'react'; import {createRoot} from 'react-dom/client'; import {AccountsWorkspace,ContentsWorkspace,FinanceWorkspace} from './components/modules/records-workspace'; import {ReflectionWorkspace} from './components/modules/reflection-workspace'; function Harness(){ const [page,setPage]=useState('账号资产'); return <main style={{padding:16,minWidth:0}}><nav aria-label="测试导航" style={{display:'flex',gap:8,flexWrap:'wrap'}}>{['账号资产','内容库','内容日历','收入管理','复盘实验'].map(label=><button key={label} onClick={()=>setPage(label)}>{label}</button>)}</nav>{page==='账号资产'?<AccountsWorkspace/>:page==='内容库'?<ContentsWorkspace/>:page==='内容日历'?<ContentsWorkspace calendar/>:page==='收入管理'?<FinanceWorkspace/>:<ReflectionWorkspace/>}</main>}; createRoot(document.getElementById('root')).render(<Harness/>);`, resolveDir: process.cwd(), loader: "tsx" },
    outfile: "records-harness.js", bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"test"' },
  });
  harnessScript = bundle.outputFiles.find((file) => file.path.endsWith(".js"))!.text;
  harnessStyles = (await Promise.all(["app/globals.css", "components/modules/workspace-shared.css", "components/modules/workflow.css","components/modules/ledger.css"].map((path) => readFile(path, "utf8")))).join("\n") + "\n" + bundle.outputFiles.filter((file) => file.path.endsWith(".css")).map((file) => file.text).join("\n");
});

type Row = Record<string, unknown> & { id: string };
test.setTimeout(20_000);
test.use({ timezoneId: "Asia/Shanghai" });
async function setup(page: Page) {
  await page.route("**/records-harness.js", (route) => route.fulfill({ contentType: "text/javascript", body: harnessScript }));
  await page.route(/\/$/, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${harnessStyles}</style></head><body><div id="root"></div><script src="/records-harness.js"></script></body></html>` }));
  const rows: Record<string, Row[]> = {
    accounts: [{ id: "a1", name: "测试账号", platform: "wechat", status: "active" }],
    contents: [{ id: "c1", accountId: "a1", title: "原始内容", contentType: "视频", stage: "scheduled", plannedAt: "2026-10-26T08:00:00.000Z", publishedAt: null }],
    finance: [], reviews: [], experiments: [],
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request(); const url = new URL(request.url()); const kind = url.pathname.split("/").at(-1)!;
    let data: unknown = [];
    if (kind === "bootstrap") data = { mode: "local", source: "local-d1", readOnly: false, needsOnboarding: false, counts: { accounts: 1, contents: 1 }, metrics: null, actions: [] };
    else if (kind === "accounts" && url.searchParams.has("references")) {
      const works = rows.contents.filter(r => r.accountId === url.searchParams.get("id"));
      data = { works, finance: [], reviews: [] };
    }
    else if (rows[kind]) {
      const id = url.searchParams.get("id"); const index = rows[kind].findIndex((row) => row.id === id);
      if (request.method() === "POST") { data = { ...request.postDataJSON(), id: `${kind}-${rows[kind].length}` }; rows[kind].push(data as Row); }
      else if (request.method() === "PATCH") { rows[kind][index] = { ...rows[kind][index], ...request.postDataJSON() }; data = rows[kind][index]; }
      else if (request.method() === "DELETE") { rows[kind].splice(index, 1); data = { deleted: true }; }
      else data = kind === "finance" ? { entries: rows.finance, summary: { totalIncomeMinor: rows.finance.filter((r) => r.settlementStatus !== "cancelled").reduce((n, r) => n + Number(r.amountMinor), 0), totalExpenseMinor: 0, settledIncomeMinor: 0, pendingIncomeMinor: 0, currency: "CNY", excludedCurrencies: [] } } : rows[kind];
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data }) });
  });
  await page.goto("/", { waitUntil: "networkidle" });
}
async function navigate(page: Page, label: string) {
  const mobile: Record<string, string> = { "内容库": "内容", "内容日历": "日程", "收入管理": "收入" };
  const button = page.getByRole("button", { name: label, exact: true });
  const count = await button.count();
  for (let i = 0; i < count; i++) if (await button.nth(i).isVisible()) { await button.nth(i).click(); return; }
  if (mobile[label]) { await page.getByRole("button", { name: mobile[label], exact: true }).click(); return; }
  await page.getByRole("button", { name: /更多/ }).click();
  await page.getByRole("button", { name: label, exact: true }).last().click();
}
test.beforeEach(async ({ page }) => { await setup(page); });

test("account details edit and explicit delete cancellation", async ({ page }) => {
  await navigate(page, "账号资产");
  await page.getByRole("button", { name: /查看账号 测试账号/ }).click();
  await page.getByRole("textbox", { name: "账号名称", exact: true }).fill("修改账号");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("保存成功");
  await page.getByRole("button", { name: /查看账号 修改账号/ }).click();
  await page.getByRole("button", { name: "删除记录", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("原始内容");
  await expect(page.getByRole("button",{name:"确认删除"})).toHaveCount(0);
  await page.getByRole("button", { name: "取消删除", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "账号名称", exact: true })).toHaveValue("修改账号");
});
test("account deletion previews transfer before any write", async ({page}) => {
  const patches: unknown[] = [];
  await page.route("**/api/accounts*", route => {
    const request = route.request();
    if (request.method() === "PATCH") {
      patches.push(request.postDataJSON());
      return route.fulfill({json:{data:{works:1,finance:0,reviews:0,token:"preview"}}});
    }
    if (request.url().endsWith("/accounts")) return route.fulfill({json:{data:[
      {id:"a1",platform:"xiaohongshu",name:"测试账号",status:"paused"},
      {id:"a2",platform:"wechat",name:"接收账号",status:"active"}
    ]}});
    return route.fallback();
  });
  await page.reload();
  await page.getByRole("button",{name:/查看账号 测试账号/}).click();
  await page.getByRole("button",{name:"删除记录"}).click();
  await page.getByLabel("全部转移到").selectOption("a2");
  await page.getByRole("button",{name:"预览转移"}).click();
  await expect(page.getByRole("button",{name:"备份并确认合并"})).toBeVisible();
  expect(patches).toEqual([{mergeInto:"a2",preview:true}]);
});

test("account deletion requires successful empty check", async ({page}) => {
  let failed = true;
  await page.route("**/api/accounts*references=1", route => failed
    ? route.fulfill({status:503,json:{data:{message:"读取失败"}}})
    : route.fulfill({json:{data:{works:[],finance:[],reviews:[]}}}));
  await page.getByRole("button",{name:/查看账号 测试账号/}).click();
  await page.getByRole("button",{name:"删除记录"}).click();
  await expect(page.getByRole("alert")).toContainText("读取失败");
  await expect(page.getByRole("button",{name:"确认删除"})).toHaveCount(0);
  failed = false;
  await page.getByRole("button",{name:"重新检查"}).click();
  await page.getByRole("button",{name:"确认删除"}).click();
  await expect(page.getByRole("status")).toContainText("删除成功");
});
test("content details retain schedule and open in calendar", async ({ page }) => {
  await navigate(page, "内容库");
  await page.getByRole("button", { name: /查看内容 原始内容/ }).click();
  await page.getByRole("textbox", { name: "内容标题", exact: true }).fill("改后内容");
  await expect(page.getByLabel("计划发布时间", { exact: true })).toHaveValue("2026-10-26T16:00");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await navigate(page, "内容日历");
  await page.getByRole("button",{name:"日历月份"}).click();
  const picker = page.getByRole("group",{name:"选择月份"});
  const delta = 2026 - parseInt(await picker.locator("strong").innerText());
  for(let i=0;i<Math.abs(delta);i++) await picker.getByRole("button",{name:delta>0?"下一年":"上一年"}).click();
  await picker.getByRole("button",{name:"10月",exact:true}).click();
  await page.getByRole("button", { name: /查看内容 改后内容/ }).click();
  await expect(page.getByRole("textbox", { name: "内容标题", exact: true })).toHaveValue("改后内容");
});
test("failed save keeps user input and locks duplicate submissions", async ({ page }) => {
  await navigate(page, "账号资产"); await page.getByRole("button", { name: "新增账号", exact: true }).click();
  await page.getByLabel("账号名称", { exact: true }).fill("保留输入");
  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  let writes = 0;
  await page.route("**/api/accounts", async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    writes++; await gate;
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ data: { message: "名称重复，请修改。" } }) });
  });
  await page.getByRole("button", { name: "创建记录", exact: true }).click();
  try { await expect(page.getByRole("button", { name: "正在保存…", exact: true })).toBeDisabled(); } finally { release(); }
  await expect(page.getByRole("alert")).toContainText("名称重复");
  await expect(page.getByLabel("账号名称", { exact: true })).toHaveValue("保留输入"); expect(writes).toBe(1);
});
test("finance converts yuan exactly, refreshes summary and deletes after confirmation", async ({ page }) => {
  await navigate(page, "收入管理"); await page.getByRole("button", { name: "新增流水", exact: true }).click();
  await page.getByLabel("关联账号", { exact: true }).selectOption("a1");
  await page.getByLabel("金额（元）", { exact: true }).fill("12.30");
  await page.getByLabel("发生日期", { exact: true }).fill("2026-10-26");
  const request = page.waitForRequest((r) => r.url().endsWith("/api/finance") && r.method() === "POST");
  await page.getByRole("button", { name: "创建记录", exact: true }).click();
  expect((await request).postDataJSON().amountMinor).toBe(1230);
  await expect(page.getByRole("status")).toContainText("保存成功");
  await page.getByRole("button", { name: /查看流水/ }).click(); await page.getByRole("button", { name: "删除记录", exact: true }).click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("删除成功");
});
test("review and experiment expose full actionable forms", async ({ page }) => {
  await navigate(page, "复盘实验"); await page.getByRole("button", { name: "新增复盘", exact: true }).click();
  await page.getByLabel("关联账号", { exact: true }).selectOption("a1");
  await page.getByLabel("复盘标题", { exact: true }).fill("完整复盘");
  for (const label of ["亮点", "问题", "假设", "证据", "下一步"]) await page.getByLabel(label, { exact: true }).fill(label);
  await page.getByRole("button", { name: "创建记录", exact: true }).click();
  await page.getByRole("button", { name: /查看复盘 完整复盘/ }).click();
  await expect(page.getByLabel("证据", { exact: true })).toHaveValue("证据");
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.getByRole("button", { name: "新增实验", exact: true }).click();
  for (const label of ["实验名称", "目标", "假设", "变量", "对照", "核心指标", "护栏指标", "结果", "结论"]) await page.getByLabel(label, { exact: true }).fill(label);
  await page.getByRole("button", { name: "创建记录", exact: true }).click();
  await expect(page.getByRole("button", { name: /查看实验 实验名称/ })).toBeVisible();
});
test("workspace fits narrow screens and dark theme", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await navigate(page, "内容库"); await page.getByRole("button", { name: "新增内容", exact: true }).click();
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByLabel("内容标题", { exact: true })).toBeVisible();
});
test("dashboard content selection is consumed once and cleared on reentry", async ({ page }) => {
  await page.evaluate(() => sessionStorage.setItem("creator-base:open-content", "c1"));
  await navigate(page, "内容库");
  await expect(page.getByRole("dialog", { name: "内容详情" })).toBeVisible();
  await expect(page.getByLabel("内容标题", { exact: true })).toHaveValue("原始内容");
  expect(await page.evaluate(() => sessionStorage.getItem("creator-base:open-content"))).toBeNull();
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await navigate(page, "账号资产"); await navigate(page, "内容库");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("stale dashboard selection is discarded without opening another record", async ({ page }) => {
  await page.evaluate(() => sessionStorage.setItem("creator-base:open-content", "missing"));
  await navigate(page, "内容库");
  await expect(page.getByRole("button", { name: /查看内容 原始内容/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("creator-base:open-content"))).toBeNull();
});

test("unmounted deferred load cannot consume a newer content selection", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>((resolve) => { started = resolve; });
  let finished!: () => void;
  const settled = new Promise<void>((resolve) => { finished = resolve; });
  let deferred = true;
  await page.route("**/api/contents", async (route) => {
    if (!deferred) return route.fallback();
    deferred = false; started(); await gate;
    try { await route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [{ id: "c1", accountId: "a1", title: "旧请求", stage: "scheduled" }] }) }); }
    catch { /* Aborted requests must not affect the active workspace. */ }
    finally { finished(); }
  });
  await navigate(page, "内容库"); await pending;
  await navigate(page, "账号资产");
  await expect(page.getByRole("button", { name: /查看账号 测试账号/ })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("creator-base:open-content", "c1"));
  release(); await settled;
  // Let the obsolete response and React effects finish before inspecting storage.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => sessionStorage.getItem("creator-base:open-content"))).toBe("c1");
  await navigate(page, "内容库");
  await expect(page.getByRole("dialog", { name: "内容详情" })).toBeVisible();
  await expect(page.getByLabel("内容标题", { exact: true })).toHaveValue("原始内容");
});

test("dependency load failure retains reviews and blocks association saves until retry", async ({ page }) => {
  await page.route("**/api/reviews", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: [{ id: "r1", accountId: "a1", title: "保留复盘", status: "open" }] }) }));
  let unavailable = true;
  await page.route("**/api/accounts", (route) => unavailable ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ data: { message: "关联账号读取失败" } }) }) : route.fallback());
  await navigate(page, "复盘实验");
  await expect(page.getByRole("button", { name: /查看复盘 保留复盘/ })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("关联");
  await page.getByRole("button", { name: /查看复盘 保留复盘/ }).click();
  await expect(page.getByRole("button", { name: "保存修改", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  unavailable = false;
  await page.getByRole("button", { name: "重试读取", exact: true }).click();
  await page.getByRole("button", { name: /查看复盘 保留复盘/ }).click();
  await expect(page.getByRole("button", { name: "保存修改", exact: true })).toBeEnabled();
});
test("content search, platform/status filters and pagination compose correctly", async ({ page }) => {
  await page.route("**/api/contents", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: Array.from({ length: 15 }, (_, index) => ({ id: `many-${index}`, accountId: "a1", title: `分页内容 ${index + 1}`, stage: index < 12 ? "scheduled" : "creating", plannedAt: "2026-10-26T08:00:00.000Z" })) }) }));
  await navigate(page, "内容库");
  await expect(page.getByRole("button", { name: /查看内容 分页内容/ })).toHaveCount(12);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.getByRole("button", { name: /查看内容 分页内容/ })).toHaveCount(3);
  await page.getByLabel("筛选状态").selectOption("creating");
  await expect(page.getByRole("button", { name: /查看内容 分页内容/ })).toHaveCount(3);
  await page.getByLabel("筛选平台").selectOption("douyin");
  await expect(page.getByText(/暂无匹配记录/)).toBeVisible();
  await page.getByLabel("筛选平台").selectOption("");
  await page.getByLabel("搜索内容").fill("分页内容 15");
  await expect(page.getByRole("button", { name: /查看内容 分页内容/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "下一页", exact: true })).toBeDisabled();
});

test("inline saves persist and income opens on the right work",async({page})=>{
  await navigate(page,"内容库");
  const title=page.getByLabel("标题 · 原始内容",{exact:true});
  await title.fill("联动测试");
  await title.press("Tab");
  await expect(page.getByLabel("标题 · 联动测试",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"记收入",exact:true}).click();
  await expect(page.getByLabel("关联作品",{exact:true})).toHaveValue("c1");
  await expect(page.getByLabel("关联账号",{exact:true})).toHaveValue("a1");
});

test("停用不删除历史，恢复后重新出现在新增作品选项",async({page})=>{
  await page.getByRole("button",{name:"停用",exact:true}).click();
  await expect(page.getByRole("button",{name:"恢复",exact:true})).toBeVisible();
  await navigate(page,"内容库");
  await page.getByRole("button",{name:"新增内容",exact:true}).click();
  await expect(page.getByLabel("关联账号",{exact:true}).locator("option[value=a1]")).toHaveCount(0);
  await page.getByRole("button",{name:"关闭详情"}).click();
  await navigate(page,"账号资产");
  await page.getByRole("button",{name:"恢复",exact:true}).click();
  await expect(page.getByRole("button",{name:"停用",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"编辑",exact:true}).click();
  await expect(page.getByLabel("账号名称",{exact:true})).toHaveValue("测试账号");
});
