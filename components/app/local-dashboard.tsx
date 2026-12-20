"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { chinaDate, buildOverview, type OverviewFilters, type OverviewSource } from "../../lib/application/overview";
import type { OperationsPage } from "../navigation/desktop-sidebar";
import { readApiData, safeClientError } from "../../lib/http/client";
import { MetricIcon } from "./metric-icon";
import { DashboardCharts } from "./dashboard-charts";
const platformNames: Record<string, string> = { wechat: "微信公众号", xiaohongshu: "小红书", douyin: "抖音", kuaishou: "快手", bilibili: "哔哩哔哩", youtube: "YouTube" };
const money = (n: number) => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" }).format(n / 100);
export function LocalDashboard({ onNavigate }: { onNavigate(page: OperationsPage): void }) {
  const [source, setSource] = useState<OverviewSource | null>(null);
  const [filters, setFilters] = useState<OverviewFilters>({ range: "all", platform: "all", accountId: "all", scope: "all" });
  const [error, setError] = useState(""); const [loading, setLoading] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try { const response = await fetch("/api/overview", { cache: "no-store", signal }); setSource(await readApiData<OverviewSource>(response)); setError(""); }
    catch (reason) { if (!(reason instanceof DOMException && reason.name === "AbortError")) setError(safeClientError(reason)); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void Promise.resolve().then(() => { if (!controller.signal.aborted) return load(controller.signal); }); return () => controller.abort(); }, [load]);
  const result = useMemo(() => source ? buildOverview(source, filters) : null, [source, filters]);
  function openContent(id: string) { window.sessionStorage.setItem("creator-base:open-content", id); onNavigate("contents"); }
  if (!source || !result) return <section className="module-panel"><h1>经营总览</h1>{error ? <p role="alert">{error}</p> : <p role="status">正在汇总本地记录…</p>}<button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}>重新加载</button></section>;
  const filteredAccounts = source.accounts.filter((a) => filters.platform === "all" || a.platform === filters.platform);
  const today=chinaDate(new Date());
  const due=source.finance.filter(f=>f.direction==="income"&&f.settlementStatus!=="cancelled"&&f.amountMinor>f.settledAmountMinor);
  const late=due.filter(f=>f.expectedSettlementAt&&chinaDate(f.expectedSettlementAt)<today);
  const schedule=source.contents.filter(c=>!c.publishedAt&&c.stage==="scheduled"&&c.plannedAt&&chinaDate(c.plannedAt)<=today);
  return <section className="operations-overview fw-dashboard" aria-labelledby="operations-overview-title">
    <header className="fw-dashboard-heading"><div><h1 id="operations-overview-title">经营总览</h1><p className="fw-muted">{filters.range === "all" ? "全部历史记录" : `最近 ${filters.range} 天`} · 按北京时间统计</p></div><button type="button" className="primary-action" onClick={() => onNavigate("contents")}>管理发布记录 ↗</button></header>
    <div className="fw-toolbar" aria-label="看板控制区">
      <label>时间范围<select aria-label="看板时间范围" value={filters.range} onChange={(e) => setFilters({ ...filters, range: e.target.value as OverviewFilters["range"] })}><option value="all">全部历史</option><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="90">最近 90 天</option></select></label>
      <label>平台<select aria-label="看板平台" value={filters.platform} onChange={(e) => setFilters({ ...filters, platform: e.target.value, accountId: "all" })}><option value="all">全部平台</option>{[...new Set(source.accounts.map((a) => a.platform))].map((p) => <option key={p} value={p}>{platformNames[p] ?? p}</option>)}</select></label>
      <label>账号<select aria-label="看板账号" value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}><option value="all">全部账号与待归属</option>{filteredAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {platformNames[a.platform]??a.platform}</option>)}</select></label>
      <label>业务范围<select aria-label="看板业务范围" value={filters.scope} onChange={(e) => setFilters({ ...filters, accountId: "all", scope: e.target.value as OverviewFilters["scope"] })}><option value="all">全部业务</option><option value="owned">自有账号</option><option value="external">外部供稿 / 待归属</option></select></label>
      <button type="button" className="secondary-action" disabled={loading} onClick={() => void load()}>{loading ? "正在刷新…" : "刷新数据"}</button><button type="button" className="secondary-action" onClick={() => onNavigate("sources")}>导入与平台接入</button><button type="button" className="secondary-action" onClick={() => onNavigate("settings")}>备份与安全</button>
    </div>
    {error ? <p role="alert" className="module-error">{error}（保留上次成功读取的数据）</p> : null}
    <div className="fw-stat-grid" aria-label="本地经营记录概况">
      <button type="button" data-metric="works" onClick={() => onNavigate("contents")}><span>内容记录 ↗<MetricIcon kind="works" /></span><strong>{result.contentCount}</strong><small>其中已发布 {result.publishedCount} 篇</small></button>
      <button type="button" data-metric="revenue" onClick={() => onNavigate("finance")}><span>收入合计 ↗<MetricIcon kind="revenue" /></span><strong>{money(result.incomeMinor)}</strong><small>{result.financeCount} 笔收支记录</small></button>
      <button type="button" data-metric="settled" onClick={() => onNavigate("finance")}><span>已结算 ↗<MetricIcon kind="settled" /></span><strong>{money(result.settledMinor)}</strong><small>含部分结算的已收金额</small></button>
      <button type="button" data-metric="pending" onClick={() => onNavigate("finance")}><span>待结算 ↗<MetricIcon kind="pending" /></span><strong>{money(result.pendingMinor)}</strong><small>支出 {money(result.expenseMinor)} · 净收益 {money(result.incomeMinor - result.expenseMinor)}</small></button>
    </div>
    <p className="dc-caption"><button type="button" className="text-button" onClick={() => onNavigate("accounts")}>账号与选题 ↗ {result.accountCount} 个自有账号</button><span>含 {result.externalCount} 条外部供稿 / 待归属作品，不计入自有账号。</span></p>
    {result.excludedCurrencyCount ? <p role="status">另有 {result.excludedCurrencyCount} 条非人民币流水，未混入以上人民币汇总。</p> : null}
    <div className="cw-workspace lg-today"><strong>全部账号待办</strong>
      <button onClick={()=>onNavigate("calendar")}>今日及逾期排期 <b>{schedule.length}</b></button>
      <button onClick={()=>{sessionStorage.setItem("creator-base:due","1");onNavigate("finance");}}>待收款 <b>{due.length}</b> 笔{late.length>0 && ` · 逾期 ${late.length} 笔`}</button>
    </div>
    <DashboardCharts result={result} openContent={openContent} openDate={(date) => { window.sessionStorage.setItem("creator-base:content-date", JSON.stringify({ date, platform: filters.platform, accountId: filters.accountId, scope: filters.scope })); onNavigate("contents"); }} filterPlatform={(platform) => setFilters({ ...filters, platform, accountId: "all" })} />
    <div className="fw-chart-grid"><section className="fw-surface"><header><h2>最近内容</h2><button type="button" className="text-button" onClick={() => onNavigate("contents")}>查看全部 ↗</button></header>{result.recent.length ? <ul className="fw-recent-list">{result.recent.map((c) => <li key={c.id}><span>{c.title}</span><small>{source.accounts.find((a) => a.id === c.accountId)?.name}</small><button type="button" className="text-button" onClick={() => openContent(c.id)}>查看作品</button></li>)}</ul> : <p>当前范围暂无内容，可切换到全部历史。</p>}</section><section className="fw-surface"><header><h2>作品表现</h2></header><strong className="fw-large-number">{result.views === null ? "暂无阅读或播放数据" : result.views.toLocaleString("zh-CN")}</strong><p>{result.views === null ? "打开一篇作品，填入阅读量或播放量，保存后即可查看汇总。" : `阅读 / 播放 · ${result.snapshotCount} 篇作品有记录。每篇只算这段时间内最后一次填写的累计值。`}</p><div className="fw-actions"><button type="button" className="secondary-action" onClick={() => onNavigate("contents")}>补录作品表现</button><button type="button" className="text-button" onClick={() => onNavigate("reviews")}>写复盘 ↗</button></div></section></div>
  </section>;
}
