"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { readApiData, safeClientError } from "../../lib/http/client";
interface BackupRecord { id: string; createdAt: string; checksum: string }
interface RestorePreview { counts: Record<string, number>; newRows: number; existingRows: number; conflicts: number; canRestore: boolean }
const tableNames: Record<string, string> = { accounts: "账号", contents: "内容", finance_entries: "收支", reviews: "复盘", experiments: "实验", content_snapshots: "表现快照", account_aliases: "账号曾用名", imported_row_keys: "导入记录标识", import_batches: "导入批次" };
async function callSafety<T = BackupRecord[]>(body?: unknown): Promise<T> {
  const response = await fetch("/api/safety", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  return readApiData<T>(response);
}
export function SafetyWorkspace() {
  const [records, setRecords] = useState<BackupRecord[]>([]); const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const selection = useRef(0);
  const [backup, setBackup] = useState<unknown>(null); const [preview, setPreview] = useState<RestorePreview | null>(null); const [confirmation, setConfirmation] = useState("");
  const load = useCallback(async () => { setRecords(await callSafety()); }, []);
  useEffect(() => { let active = true; void Promise.resolve().then(() => { if (active) return load(); }).catch((reason) => { if (active) setError(safeClientError(reason)); }); return () => { active = false; }; }, [load]);
  async function action(type: "create" | "preview" | "restore") {
    if (lock.current) return;
    if (type === "restore" && (!preview?.canRestore || confirmation !== "合并恢复" || !window.confirm("仅补回缺失记录，保留当前记录。操作前会自动创建备份，确认继续？"))) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await callSafety<RestorePreview & {restoredRows:number; skippedRows:number}>({ action: type, backup, confirmation });
      if (type === "preview") { setPreview(result); setNotice("预演完成，尚未修改当前数据。"); }
      else { await load(); setNotice(type === "create" ? "备份已创建。请下载到其他磁盘或云盘，避免与本机数据一同丢失。" : `已补回 ${result.restoredRows} 条记录，跳过 ${result.skippedRows} 条完全相同记录。`); if (type === "restore") { setPreview(null); setConfirmation(""); } }
    } catch (reason) { setError(safeClientError(reason)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="module-panel"><header className="fw-dashboard-heading"><div><h1>备份与安全</h1><p className="fw-muted">备份保存在本机。建议再下载一份，存到其他设备。</p></div><button type="button" className="primary-action" disabled={busy} onClick={() => void action("create")}>{busy ? "正在处理…" : "创建备份"}</button></header>
    <div className="security-summary"><strong>本地优先</strong><span>包含账号、作品、收支、复盘、实验、作品表现和导入历史。不含平台密钥。</span></div>
    {error ? <p role="alert" className="module-error">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    <section className="fw-surface"><header><h2>备份历史</h2><button type="button" className="text-button" disabled={busy} onClick={() => { void load().catch((reason) => setError(safeClientError(reason))); }}>刷新备份列表</button></header>{records.length ? <ul className="fw-snapshot-list">{records.map((record) => <li key={record.id}><time>{new Date(record.createdAt).toLocaleString("zh-CN")}</time><details><summary>校验码</summary><code>{record.checksum}</code></details><a className="secondary-action" href={`/api/safety?id=${encodeURIComponent(record.id)}`} download>下载备份</a></li>)}</ul> : <p className="fw-muted">还没有页面备份，请创建第一份。现有本地工具创建的SQL备份仍可使用原恢复工具。</p>}</section>
    <section className="fw-surface fw-restore"><h2>校验与合并恢复</h2><p>选择从本页下载的备份，先查看能补回哪些记录。只补缺失项，不覆盖你的新修改。遇到同一条记录内容不同，恢复会暂停。</p><label className="fw-upload">备份文件（JSON，最大 20 MB，每张表最多 2 万条）<input type="file" accept=".json,application/json" aria-label="恢复备份文件" disabled={busy} onChange={(event) => { const current = ++selection.current; const file = event.target.files?.[0]; setNotice(""); setBackup(null); setPreview(null); setConfirmation(""); setError(""); if (!file) return; if (file.size > 20 * 1024 * 1024) { setError("备份超过20MB，请使用本地恢复工具。"); return; } void file.text().then((text) => { if(current===selection.current) setBackup(JSON.parse(text)); }).catch(() => { if(current===selection.current) setError("无法读取备份，请选择完整的 JSON 备份文件。"); }); }} /></label><button type="button" className="secondary-action" disabled={busy || !backup} onClick={() => void action("preview")}>预览恢复结果</button>
    {preview ? <div className="fw-restore-preview"><p>待补回 {preview.newRows} 条 · 已存在 {preview.existingRows} 条 · 冲突 {preview.conflicts} 条</p><ul>{Object.entries(preview.counts).map(([name, count]) => <li key={name}>{tableNames[name] ?? name}：{count} 条</li>)}</ul>{preview.canRestore ? <><label>输入“合并恢复”以确认<input aria-label="恢复确认文字" value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></label><button type="button" className="primary-action" disabled={busy || confirmation !== "合并恢复"} onClick={() => void action("restore")}>确认合并恢复</button></> : <p role="alert">存在冲突，当前记录保持不变。若要完整回到旧版本，请使用独立数据目录和本地恢复工具。</p>}</div> : null}</section>
  </section>;
}
