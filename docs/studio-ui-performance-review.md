# 创作基地工作台审查与验证

日常操作应当能直接回答三个问题。今天要发什么，发完如何记一笔，还有多少钱没收到。保留发布记录、排期与收入的不同视图，共用同一套记录。首页负责汇总和跳转，导入与备份是低频操作，需要把后果说清楚。

## 根因与改动

| 代码位置 | 原先的后果 | 处理和取舍 |
| --- | --- | --- |
| app/globals.css、components/modules/workflow.css | 主按钮默认 10px，只有在表单内才被放大。下载链接和按钮的文字基线不同。导航选中标记叠加多套旧阴影 | 统一主要操作字号、垂直居中、悬停与禁用状态。选中项用底色和字重。桌面与移动导航复用矢量图标。保留减少动画偏好 |
| components/modules/operations-modules.tsx、reconciliation-panel.tsx | 全局隐藏文件控件，整表入口无法选择文件。另一入口把示例当真实待导入数据。旧模块还带有一套不再使用的业务页面 | 恢复可见文件控件，空输入不允许预览，按导入目标提示中文列名。移除重复页面分支，统一由 workflows-module.tsx 分发。只做文件导入，未增加平台授权 |
| components/modules/workspace-shared.tsx、ledger.css | 系统月份控件外观不可控。日期和月份交叉筛选会造成假空白。过粗焦点框压住相邻单元格 | 选择日期自动对齐月份，主动换月清除日期。窄屏弹层居中，桌面锚定。状态菜单用原生选择器渐进增强，旧浏览器可能仍显示系统菜单。保留键盘焦点 |
| components/modules/safety-workspace.tsx | 校验码挤占操作区域，连选两份文件时旧读取可能覆盖新选择 | 校验码折叠，下载靠右。只接收最后一次选取结果。预览和确认分开，保留冲突阻止规则 |
| components/app/operations-app.tsx、dashboard-charts.tsx | 切页反复读取启动状态，空日期也占用键盘焦点，折叠的明细表已全部渲染 | 首次及返回总览时检查启动状态。其他页仍各自拉取最新记录。零发布日仅作标记，展开才渲染明细。排行限制高度，需内部滚动 |
| app/api/overview/route.ts | 每篇只用最新读数，却把所有历史传给浏览器 | 使用已有 content_snapshots_latest 索引，每篇只取北京时间明天之前最新的一条，同刻取先写入行。详情仍能读取历史。所有现有时间范围都截止今天，故再筛起始日等价。若增加自定义历史截止日，必须把截止日传给查询 |

## 实测范围

- 本机预览只读。8 个账号容器、277 条作品、48 笔收支、0 条表现记录。未核对飞书源表。优化前首页接口 130,607 字节，三次耗时 41.65、40.27、38.58 毫秒。当前真实瓶颈不能归因为表现记录过多。
- 从总览依次访问排期、发布、收入、账号、复盘、导入、备份。接口请求从 26 降到 19，减少约 27%。首页页面元素从 2,036 减到约 1,535。没有测出整页加载提速比例。
- Chrome 以 320、390、768、1024、1440 像素宽度巡检八页。检查页面水平溢出、月份弹层完整可见和 Esc 关闭、导入控件及空值状态。320 宽初测弹层只有 92.9% 可见，调整后五档通过。设备模拟不能代替真机 Safari 验收。表格和热力图仍允许区域内横向滚动。
- 内存 SQLite 合成 277 篇 × 365 天，加未来时间、同刻重复两条，共 101,107 条。相同数据分别跑旧查询和新查询，各预热一次再取五次中位数。接口响应生成、解析和总览汇总从 537.74 降至 4.49 毫秒，响应体从 14,413,035 降至 102,894 字节。全部、7、30、90 天均得到 27,700 次。此项没有网络、绘制或真实平台调用，不能据此推断最大承载量。
- 明确上限见 lib/backup/portable.ts 和 safety-workspace.tsx。网页恢复单表超过 20,000 条会被拒绝，文件超过 20 MiB 也会被拒绝。若 277 篇每天各记一次，第 73 天将有 20,221 条。此为推算，实际当前为零。生成备份和恢复限制不同，不能凭下载成功判断可恢复。接入每日采集之前，应在独立目录做完整备份恢复演练，超过限制时用数据库级备份。此次未改备份格式，也未在正式库演练恢复。
- 仍需留意作品、流水按全表加载，列表每页显示 12 条只减少绘制，未减少传输。后续优先测一万条作品的搜索、排序和跨页收入关联，再决定是否采用服务端分页，以免分页导致汇总少算。

## 复测

在项目根目录的 PowerShell 执行。只读巡检要求本机已有记录且服务已启动。写入测试使用隔离数据。

```powershell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run --maxWorkers=3
node --import tsx --test tests/operations-ui.test.mjs
$env:STUDIO_SCALE='1'
node node_modules/vitest/vitest.mjs run tests/vitest/overview-scale.test.ts --reporter=verbose
$env:MATRIX_COMPASS_E2E_URL='http://127.0.0.1:4173'
node node_modules/@playwright/test/cli.js test records-workspace.spec.ts --project desktop-1440 --project mobile-390
$env:MATRIX_COMPASS_E2E_URL='http://127.0.0.1:3000'
$env:MATRIX_COMPASS_READONLY='1'
node node_modules/@playwright/test/cli.js test studio-readonly.spec.ts --reporter=list
```

本轮通过 248 项 Vitest、11 项界面结构测试、24 项隔离浏览器测试、5 个尺寸的只读巡检和类型检查。未运行完整发布流程。只读巡检包含固定等待，日志时间仅供定位，不作为首屏性能指标。
