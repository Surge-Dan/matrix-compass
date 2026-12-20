"use client";
import { useRef, useState } from "react";
import { readApiData, safeClientError } from "../../lib/http/client";

interface Receipt { sourceContents: number; sourceRows: number; newContents: number; matchedContents: number; newFinance: number; matchedFinance: number; linkedFinance: number; newReviews: number; externalContents: number; skipped: number; sourceIncomeMinor: number; acceptedIncomeMinor: number; sourceSettledMinor: number; pending: { sourceId: string; message: string }[]; conflicts: { sourceId: string; message: string }[] }
const money = (n: number) => `¥${(n / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2 })}`;
export function ReconciliationPanel() {
  const [file, setFile] = useState<File | null>(null); const [preview, setPreview] = useState<{ receipt: Receipt; token: string } | null>(null);
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function run(commit: boolean) {
    if (!file || lock.current) return;
    if (commit && !window.confirm("确认整表补齐？将先备份，再补缺失作品、收入和复盘；不覆盖现有金额或复盘编辑。")) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const form = new FormData(); form.set("file", file); form.set("action", commit ? "commit" : "preview"); if (preview) form.set("token", preview.token);
      const response = await fetch("/api/imports/reconcile", { method: "POST", body: form });
      const data = await readApiData<{ receipt: Receipt; token: string }>(response);
      setPreview(data); setDone(commit); if (commit) window.dispatchEvent(new Event("creator-base:import-change"));
    } catch (reason) { setError(safeClientError(reason)); } finally { lock.current = false; setBusy(false); }
  }
  const r = preview?.receipt;
  return <section className="fw-surface" aria-label="飞书整表对账补齐"><header><h2>导入飞书发布记录</h2><span>作品、收入和复盘一起导入</span></header><p>选择从飞书导出的发布记录表。已有记录会核对后补齐，导入前自动备份。原表会保存在本机。</p><p className="fw-muted">没填账号的作品归入“外部供稿 · 待归属”。未填金额的收入留待补充，不计为零。</p><div className="module-form"><input aria-label="整表对账文件" type="file" accept=".xlsx,.csv" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setDone(false); setError(""); }} /><button type="button" className="secondary-action" disabled={busy || !file} onClick={() => void run(false)}>{busy ? "正在处理…" : "预览导入结果"}</button>{r && !done ? <button type="button" className="primary-action" disabled={busy || r.conflicts.length > 0} onClick={() => void run(true)}>备份并导入</button> : null}</div>{error ? <p role="alert">{error}</p> : null}{r ? <div aria-label="整表对账结果"><p>{done ? "补齐完成" : "尚未写入"} · 原表 {r.sourceRows} 行，业务内容 {r.sourceContents} 条，跳过 {r.skipped} 条占位；外部供稿 / 待归属 {r.externalContents} 条。</p><p>内容：匹配 {r.matchedContents}，新增 {r.newContents}；收入：匹配 {r.matchedFinance}，新增 {r.newFinance}，补关联 {r.linkedFinance}；新增复盘 {r.newReviews}。</p><p>原表已知收入 {money(r.sourceIncomeMinor)} · 已匹配 / 可接纳 {money(r.acceptedIncomeMinor)} · 差额 {money(r.sourceIncomeMinor - r.acceptedIncomeMinor)} · 原表已知已结算 {money(r.sourceSettledMinor)}。</p><p>待补 {r.pending.length} · 冲突 {r.conflicts.length}。缺金额不计入已知收入，也不等于无收入。</p>{[...r.conflicts, ...r.pending].map((item, index) => <p key={index}>发布序号 {item.sourceId || "未提供"}：{item.message}</p>)}{done ? <p role="status">已创建操作前备份。请在经营总览刷新查看；匹配冲突不会被强行覆盖。</p> : null}</div> : null}</section>;
}
