import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        data: endpoint === "/api/bootstrap" ? {
          mode: "local", source: "local-d1", readOnly: false, needsOnboarding: true,
          counts: { accounts: 0, contents: 0 }, metrics: null,
          actions: ["connect-feishu", "import-file", "create-manually"],
        } : [],
        meta: { requestId: "mc-appearance" },
      }),
    });
  });
  await page.goto("/", { waitUntil: "networkidle" });
});

test("theme persists after reload and overrides the system preference", async ({ page }) => {
  const initialBackground = await page.locator(".operations-app").evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.getByRole("button", { name: "切换深色模式", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "切换浅色模式", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.locator(".operations-app").evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(initialBackground);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "切换浅色模式", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator(".operations-app")).toHaveCSS("background-color", initialBackground);
});

test("the default theme follows system changes until manually selected", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("theme switching still works when browser storage is unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("Storage unavailable"); } }));
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "切换深色模式", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "切换浅色模式", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("neutral entry cards highlight only the hovered choice", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "pointer hover on desktop");
  const cards = page.locator(".onboarding-action");
  const backgrounds = await cards.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).backgroundColor));
  expect(new Set(backgrounds).size).toBe(1);
  for (let index = 0; index < 3; index++) {
    await cards.nth(index).hover();
    await expect.poll(() => cards.nth(index).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(backgrounds[index]);
    for (let other = 0; other < 3; other++) {
      if (other !== index) await expect(cards.nth(other)).toHaveCSS("background-color", backgrounds[other]);
    }
  }
});

test("review inputs and security guidance have enough room", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop module navigation");
  await page.getByRole("button", { name: "复盘实验", exact: true }).click();
  await page.getByRole("button", { name: "新增复盘", exact: true }).click();
  const titleFits = await page.getByRole("textbox", { name: "复盘标题", exact: true }).evaluate((element) => {
    const input = element as HTMLInputElement;
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = style.font;
    return context.measureText(input.placeholder).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) <= input.clientWidth;
  });
  expect(titleFits).toBe(true);
  await page.getByRole("button", { name: "关闭详情", exact: true }).click();
  await page.getByRole("button", { name: "备份与安全", exact: true }).click();
  const separation = await page.locator(".security-summary").evaluate((element) => {
    const badge = element.querySelector("strong")!.getBoundingClientRect();
    const text = element.querySelector("span")!.getBoundingClientRect();
    return text.left - badge.right;
  });
  expect(separation).toBeGreaterThanOrEqual(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("dark import controls and mobile navigation remain readable", async ({ page }) => {
  await page.getByRole("button", { name: "切换深色模式", exact: true }).click();
  await page.getByRole("button", { name: /导入 Excel \/ CSV/ }).click();
  const select = page.getByRole("combobox", { name: "导入目标", exact: true });
  await expect(select).toHaveCSS("color-scheme", "dark");
  const styles = await select.evaluate((element) => {
    const style = getComputedStyle(element);
    return { color: style.color, background: style.backgroundColor, arrowInset: style.backgroundPositionX };
  });
  expect(styles.color).not.toBe(styles.background);
  expect(styles.arrowInset).toContain("16px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
