"use client";
import { useState } from "react";
import type { buildOverview } from "../../lib/application/overview";
type Result = ReturnType<typeof buildOverview>;
const money = (n: number) => `¥${(n / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const names: Record<string, string> = { wechat: "微信公众号", xiaohongshu: "小红书", douyin: "抖音", kuaishou: "快手", bilibili: "哔哩哔哩" };
const colorFor = (label: string) => ({ wechat: 0, xiaohongshu: 1, douyin: 2, kuaishou: 3, bilibili: 4, 生活: 0, 学习: 1, 其他: 2, 工作: 3 } as Record<string, number>)[label] ?? [...label].reduce((n, c) => (n + c.charCodeAt(0)) % 5, 0);
const glyphs:Record<string,string>={
  wechat:"M13 14H9l-4 2 1-3a6 6 0 1 1 11-5M20 19l1 2-4-1a5 5 0 1 1 3-1ZM8 8h.3m3 0h.3M15 15h.3m3 0h.3",
  xiaohongshu:"M12 6Q6 3 2 5v14q5-2 10 1 5-3 10-1V5q-4-2-10 1v14M5 9h4m-4 4h3",
  douyin:"M14 4v12a5 5 0 1 1-5-5M14 4q2 6 7 6",
  kuaishou:"M5 12h10v9H5zM15 15l6-3v9l-6-3M11 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0m8 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  bilibili:"M3 7h18v13H3zM7 3l4 4m6-4-4 4M8 12v3m8-3v3"
};
function PlatformGlyph({name}:{name:string}){
  const tone=["pine","coral","lilac","gold","blue"][colorFor(name)];
  return <span className="dc-platform" aria-hidden="true" style={{"--tone":"var(--studio-"+tone+")"} as React.CSSProperties}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={glyphs[name]??"M3 5h18v14H3zM10 9v6l5-3z"}/></svg>
  </span>;
}
function Breakdown({ rows, total, currency, onSelect }: { rows: { label: string; value: number }[]; total: number; currency?: boolean; onSelect?: (label: string) => void }) {
  return rows.length ? <div className="dc-breakdown">{rows.map((row) => <div className="dc-bar-row" key={row.label}><div>{onSelect ? <button type="button" className="text-button" onClick={() => onSelect(row.label)}><PlatformGlyph name={row.label}/>{names[row.label] || row.label} ↗</button> : <span>{row.label}</span>}<strong>{currency ? money(row.value) : `${row.value} 篇`} <small>{total ? `${(row.value / total * 100).toFixed(1)}%` : ""}</small></strong></div><span className={`dc-rail dc-color-${colorFor(row.label)}`}><i style={{ width: `${total ? row.value / total * 100 : 0}%` }} /></span></div>)}</div> : <p className="fw-empty">当前筛选没有可统计记录。</p>;
}
export function DashboardCharts({ result: r, openContent, openDate, filterPlatform }: { result: Result; openContent(id: string): void; openDate(date: string): void; filterPlatform(platform: string): void }) {
  const [showDays,setShowDays] = useState(false);
  const maxDaily = Math.max(1, ...r.timeline.map((d) => d.published));
  const monthlyMax = Math.max(1, ...r.monthly.map((d) => d.amountMinor));
  const cumulativeMax = Math.max(1, r.monthly.at(-1)?.cumulativeMinor || 0);
  const width = Math.max(620, r.monthly.length * 42); const x = (i: number) => 46 + (i + .5) * (width - 78) / Math.max(1, r.monthly.length);
  const line = r.monthly.map((d, i) => `${x(i)},${210 - d.cumulativeMinor / cumulativeMax * 160}`).join(" ");
  const years = new Map<string, typeof r.timeline>();
  for (const day of r.timeline) { const year = day.date.slice(0, 4); if (!years.has(year)) years.set(year, []); years.get(year)!.push(day); }
  return <div className="dc-grid" aria-label="经营数据图表">
    <section className="fw-surface dc-wide"><header><div><p className="dc-kicker">创作足迹</p><h2>发布热力日历</h2></div><span className="fw-muted">已发布 {r.publishedCount} 篇 · 点击日期查看作品</span></header>{r.timeline.length ? <>{[...years].reverse().map(([year, days]) => {
      const padding = (new Date(`${days[0].date}T12:00:00Z`).getUTCDay() + 6) % 7;
      const columns = Math.ceil((days.length + padding) / 7);
      return <div className="dc-heat-year" key={year}><div className="dc-year-label"><strong>{year}</strong><span>{days.reduce((n, d) => n + d.published, 0)} 篇</span></div><div className="dc-heat-scroll"><div className="dc-month-markers" style={{ width: columns * 17 }}>{days.map((d, i) => i === 0 || d.date.endsWith("-01") ? <span key={d.date} style={{ left: Math.floor((i + padding) / 7) * 17 }}>{Number(d.date.slice(5, 7))}月</span> : null)}</div><div className="dc-heatmap">{Array.from({ length: padding }, (_, i) => <span key={`pad${i}`} />)}{days.map((d) => !d.published ? <span key={d.date} className="dc-quiet" title={d.date+" · 0 篇"} /> : <button type="button" key={d.date} data-level={d.published ? Math.max(1, Math.ceil(d.published / maxDaily * 4)) : 0} title={`${d.date} · ${d.published} 篇`} aria-label={`${d.date} 发布 ${d.published} 篇`} onClick={() => openDate(d.date)} />)}</div></div></div>;
    })}<div className="dc-caption"><span>{r.timeline[0].date} — {r.timeline.at(-1)?.date}</span><span>浅 → 深：少 → 多 · 空格为 0 篇</span></div><details onToggle={e=>setShowDays(e.currentTarget.open)}><summary>查看每日数据</summary>{showDays && <div className="fw-data-scroll"><table><thead><tr><th>日期</th><th>发布</th></tr></thead><tbody>{r.timeline.filter((d) => d.published).map((d) => <tr key={d.date}><td>{d.date}</td><td>{d.published} 篇</td></tr>)}</tbody></table></div>}</details></> : <p>没有已发布作品，先补充真实发布时间。</p>}</section>
    <section className="fw-surface dc-wide"><header><div><p className="dc-kicker">02 / 收入积累</p><h2>月度收入与累计</h2></div><span className="dc-key"><i/>当月收入<i/>范围内累计</span></header>{r.monthly.length ? <><div className="dc-month-scroll"><svg viewBox={`0 0 ${width} 260`} style={{ minWidth: width }} role="img" aria-label="月度收入柱状图与范围累计折线，左右金额轴均从零开始"><path d={`M40 48H${width - 30}M40 129H${width - 30}M40 210H${width - 30}`} className="dc-gridline" /><text x="4" y="35">当月 / 元</text><text x={width - 100} y="35">累计 / 元</text><text x="4" y="55">{Math.ceil(monthlyMax / 100)}</text><text x="4" y="214">0</text><text x={width - 29} y="55">{Math.ceil(cumulativeMax / 100)}</text>{r.monthly.map((d, i) => <g key={d.month}><title>{d.month}：当月 {money(d.amountMinor)}，累计 {money(d.cumulativeMinor)}</title><rect x={x(i) - 10} y={210 - d.amountMinor / monthlyMax * 160} width="20" height={d.amountMinor / monthlyMax * 160} rx="3" className="dc-month-bar" /><text x={x(i)} y="238" textAnchor="middle">{d.month.slice(2)}</text></g>)}<polyline points={line} className="dc-cumulative" />{r.monthly.map((d,i)=><circle key={d.month} cx={x(i)} cy={210 - d.cumulativeMinor / cumulativeMax * 160} r="3.5" className="dc-cumulative-point" />)}</svg></div><details><summary>查看月度金额明细</summary><div className="fw-data-scroll"><table><thead><tr><th>月份</th><th>收入</th><th>范围内累计</th></tr></thead><tbody>{r.monthly.map((d) => <tr key={d.month}><td>{d.month}</td><td>{money(d.amountMinor)}</td><td>{money(d.cumulativeMinor)}</td></tr>)}</tbody></table></div></details></> : <p>暂无已知收入金额，缺金额不视为零。</p>}{r.hasPublicationDateFallback ? <p className="dc-caption">部分收入日期沿用作品发布时间，并非到账趋势。</p> : null}</section>
    <section className="fw-surface"><header><div><p className="dc-kicker">03 / 平台贡献</p><h2>平台收入分布</h2></div><span>人民币 · 点击筛选</span></header><Breakdown rows={r.platformIncome.map((d) => ({ label: d.platform, value: d.amountMinor }))} total={r.incomeMinor} currency onSelect={filterPlatform} /></section>
    <section className="fw-surface"><header><div><p className="dc-kicker">04 / 内容重心</p><h2>内容主题构成</h2></div><span>当前范围全部内容</span></header><Breakdown rows={r.themes.map((d) => ({ label: d.label, value: d.count }))} total={r.contentCount} /></section>
    <section className="fw-surface"><header><div><p className="dc-kicker">05 / 变现方式</p><h2>收入类型构成</h2></div><span>多选类型按组合计一次</span></header><Breakdown rows={r.incomeTypes.map((d) => ({ label: d.label, value: d.amountMinor }))} total={r.incomeMinor} currency /></section>
    <section className="fw-surface"><header><div><p className="dc-kicker">06 / 作品回报</p><h2>作品收入排行</h2></div><span>按已关联收入合计</span></header>{r.ranking.length ? <ol className="dc-ranking">{r.ranking.slice(0, 10).map((d) => <li key={d.contentId}><button type="button" onClick={() => openContent(d.contentId)}><span>{d.title}</span><strong>{money(d.amountMinor)} ↗</strong></button></li>)}</ol> : <p>暂无已关联的作品收入。可在导入页使用整表对账补齐关联。</p>}{r.unlinkedIncomeMinor > 0 ? <p className="dc-caption">另有 {money(r.unlinkedIncomeMinor)} 尚未关联作品，未进入排行。</p> : null}</section>
  </div>;
}
