import { test, expect } from "@playwright/test";

test.skip(process.env.MATRIX_COMPASS_READONLY !== "1", "仅检查本机已有数据，不执行写入");
test("工作台八页只读巡检", async ({page}) => {
  let requests=0;
  const failures:string[]=[];
  page.on("pageerror",e=>failures.push(e.message));
  await page.route("**/api/**",route=>{
    requests++;
    return route.request().method()==="GET"?route.continue():route.abort();
  });
  for(const id of ["overview","calendar","contents","finance","accounts","reviews","sources","settings"]){
    const start=Date.now();
    await page.goto("/#"+id);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(350);
    if (id==="overview") await expect(page.locator(".fw-stat-grid")).toBeVisible();
    if (id==="calendar") await expect(page.locator(".lg-month")).toBeVisible();
    const stats=await page.evaluate(()=>({
      heading:document.querySelector("main h1")?.textContent,
      overflow:document.documentElement.scrollWidth-innerWidth,
      nodes:document.querySelectorAll("*").length,
      small:[...document.querySelectorAll("button,a")].filter(b=>b.getClientRects().length&&parseFloat(getComputedStyle(b).fontSize)<12).length
    }));
    console.log(id,JSON.stringify(stats),requests, Date.now()-start);
    expect.soft(stats.overflow).toBeLessThanOrEqual(1);
    if(id==="overview"){
      await expect(page.getByRole("alert")).toHaveCount(0);
      const metrics=page.locator(".fw-stat-grid button");
      await expect(metrics.locator(".metric-icon")).toHaveCount(4);
      for(const theme of ["light","dark"]){
        await page.evaluate(mode=>document.documentElement.dataset.theme=mode,theme);
        expect(await metrics.evaluateAll(cards=>new Set(cards.map(card=>getComputedStyle(card).backgroundImage)).size)).toBe(4);
        if(process.env.STUDIO_CAPTURE==="1"){
          await page.screenshot({path:test.info().outputPath(theme+".png"),animations:"disabled"});
        }
      }
    }
    if(id==="calendar"){
      const trigger=page.getByRole("button",{name:"日历月份"});
      await trigger.click();
      const panel=page.locator(".cw-month-panel");
      await expect(panel).toBeInViewport({ratio:0.99});
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }
    if(id==="contents"){
      const select=page.locator(".lg-scroll select").last();
      await expect(select).toBeVisible();
      console.log("picker",await select.evaluate(el=>getComputedStyle(el).appearance));
    }
    if(id==="accounts"){
      const edit=page.getByRole("button",{name:"编辑",exact:true}).first();
      await edit.click();
      await expect(page.getByLabel("账号操作")).toBeVisible();
      await page.getByRole("button",{name:"关闭详情"}).click();
    }
    if(id==="sources"){
      await expect(page.getByLabel("整表对账文件")).toBeVisible();
      await expect(page.getByLabel("CSV 内容")).toHaveValue("");
      await expect(page.getByRole("button",{name:"预览数据"})).toBeDisabled();
    }
  }
  expect(failures).toEqual([]);
});
