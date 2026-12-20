"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OperationsPage } from "../navigation/desktop-sidebar";
import { readApiData, safeClientError } from "../../lib/http/client";
interface ImportRecord { batchId: string; target: string; fileName: string | null; status: string; totalRows: number; successRows: number; failedRows: number; duplicateRows: number; conflictRows: number; createdAt: string; receipt?: { sourceContents: number; matchedContents: number; newContents: number; newFinance: number; newReviews: number; linkedFinance: number; sourceIncomeMinor: number; acceptedIncomeMinor: number; pending: { sourceId: string; message: string }[] } | null }
const targets: Record<string, string> = { accounts: "账号资产", contents: "内容库", finance: "收入管理", workspace: "整表对账补齐" };
const statuses: Record<string, string> = { committed: "已写入", "rolled-back": "已回滚", failed: "写入失败", preview: "处理中" };
export function ImportHistory({ onNavigate }: { onNavigate(page: OperationsPage): void }) {
  const [rows, setRows] = useState<ImportRecord[]>([]); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false); const lock = useRef(false);
  const load = useCallback(async () => { const response = await fetch("/api/imports/history", { cache: "no-store" }); setRows(await readApiData<ImportRecord[]>(response)); }, []);
  useEffect(() => { let active = true; const refresh = () => { void load().catch((reason) => { if (active) setError(safeClientError(reason)); }); }; void Promise.resolve().then(() => { if (active) refresh(); }); window.addEventListener("creator-base:import-change", refresh); return () => { active = false; window.removeEventListener("creator-base:import-change", refresh); }; }, [load]);
  async function rollback(id: string) {
    if (lock.current || !window.confirm("确认回滚本批次？该批次导入的记录（包括后来编辑过的记录）会被移除。操作前会自动备份。")) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try { const response = await fetch("/api/imports/rollback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ batchId: id }) }); await readApiData(response); await load(); setNotice("本批次已回滚，操作前备份可在备份与安全中下载。"); }
    catch (reason) { setError(safeClientError(reason)); } finally { lock.current = false; setBusy(false); }
  }
  return <section className="fw-surface fw-import-history"><header><h2>导入历史与下一步</h2><button type="button" className="text-button" disabled={busy} onClick={() => { void load().catch((reason) => setError(safeClientError(reason))); }}>刷新导入历史</button></header><div className="fw-toolbar"><button type="button" className="secondary-action" onClick={() => onNavigate("contents")}>查看与编辑内容库</button><button type="button" className="secondary-action" onClick={() => onNavigate("finance")}>查看与编辑收入</button><button type="button" className="secondary-action" onClick={() => onNavigate("overview")}>返回经营总览</button></div>{error ? <p role="alert">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    <ul className="fw-snapshot-list">{rows.map((row) => <li key={row.batchId}><div><strong>{targets[row.target] ?? "数据导入"}</strong><p>{row.fileName ?? "粘贴导入"} · {new Date(row.createdAt).toLocaleString("zh-CN")}</p><small>原表 {row.totalRows} 行 · 新增 {row.successRows} 条记录 · 待修正 {row.failedRows} 行 · {statuses[row.status] ?? row.status}</small>
      {row.receipt ? <details><summary>查看整表对账与待补明细</summary><p>原表内容 {row.receipt.sourceContents} 条，匹配 {row.receipt.matchedContents} 条，新增 {row.receipt.newContents} 条；新增收入 {row.receipt.newFinance} 笔，补关联 {row.receipt.linkedFinance} 笔，新增复盘 {row.receipt.newReviews} 条。</p><p>原表已知收入 ¥{(row.receipt.sourceIncomeMinor / 100).toFixed(2)}，已匹配 / 接纳 ¥{(row.receipt.acceptedIncomeMinor / 100).toFixed(2)}。</p>{row.receipt.pending.map((p, i) => <p key={i}>发布序号 {p.sourceId}：{p.message}</p>)}</details> : null}
      {row.target === "workspace" ? <p className="fw-muted">含历史关联回填，不支持单批回滚；请保留操作前备份，恢复前先预演核对。</p> : null}
    </div>{row.status === "committed" && row.target !== "workspace" ? <button type="button" className="danger-action" disabled={busy} onClick={() => void rollback(row.batchId)}>回滚历史批次</button> : null}</li>)}</ul>{!rows.length ? <p className="fw-muted">还没有历史批次，完成导入后会记录在这里，刷新页面后仍能查看。</p> : null}</section>;
}
