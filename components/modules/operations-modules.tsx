"use client";

import { useRef, useState } from "react";
import { ReconciliationPanel } from "./reconciliation-panel";

type ApiBody<T> = { data: T; error?: { message?: string } };
type ImportPreview = { totalRows: number; valid: unknown[]; errors: { row: number; message: string }[]; skipped?: { row: number; message: string }[] };
type ImportBatch = { batchId: string; successRows: number; failedRows: number; skippedRows?: number; duplicateRows?: number; conflictRows?: number };

const connectionGuides = [
  { name: "微信公众号", state: "官方同步 · 尚未实现", detail: "当前版本尚未实现官方授权与自动同步。文章列表和阅读分析还受主体、认证及接口权限限制。", requirements: "个人未认证公众号不能直接按已认证账号的权限接入文章列表与阅读分析。需要先核对目标接口权限，再实现本机配置、授权和同步；目前可使用文件导入。", documentation: "https://developers.weixin.qq.com/doc/subscription/api/public/api_freepublish_batchget.html" },
  { name: "小红书", state: "文件导入 · 可用", detail: "从创作中心导出文件，再预览导入本地库。", requirements: null, documentation: null },
  { name: "抖音", state: "官方同步 · 尚未实现", detail: "平台提供官方接口，但本系统尚未实现接入。需要开发者应用、对应视频权限和本人授权。", requirements: "先确认开放平台中有已审核通过的应用，并开通 video.list / video.data 等所需权限。之后还需实现授权回调、凭据保管、定时同步和按作品标识去重；拥有抖音账号本身不代表这些条件已经完成。", documentation: "https://open.douyin.com/platform/resource/docs/accession-guide/type-and-permission" },
] as const;
function messageAt(value: unknown, key: "data" | "error") {
  if (!value || typeof value !== "object") return null;
  const nested = (value as Record<string, unknown>)[key];
  if (!nested || typeof nested !== "object") return null;
  const message = (nested as Record<string, unknown>).message;
  return typeof message === "string" && message.trim() ? message : null;
}

export function getRequestErrorMessage(body: unknown) {
  return messageAt(body, "data") ?? messageAt(body, "error") ?? "暂时无法读取数据，请刷新页面或检查本地服务。";
}

function errorMessage(error: unknown, fallback = "暂时无法读取数据，请刷新页面或检查本地服务。") {
  return error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : fallback;
}

async function api<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const raw = await response.text();
  let body: ApiBody<T> | null = null;
  try { body = raw ? JSON.parse(raw) as ApiBody<T> : null; } catch { body = null; }
  if (!response.ok) throw new Error(getRequestErrorMessage(body));
  if (!body || !("data" in body)) throw new Error("本地服务返回异常，请刷新页面后重试。");
  return body.data;
}

function ErrorNotice({ message }: { message: string | null }) { return message ? <p className="module-error" role="alert">{message}</p> : null; }

export function ImportWorkspace() {
  const [target, setTarget] = useState<"accounts" | "contents" | "finance">("contents");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "commit" | "rollback" | null>(null);
  const inFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const resetPreview = () => { setPreview(null); setShowAllErrors(false); setNotice(null); setError(null); };
  const upload = async <T,>(url: string) => {
    if (!file) throw new Error("请选择需要导入的文件。");
    const form = new FormData();
    form.set("file", file);
    form.set("target", target);
    const response = await fetch(url, { method: "POST", body: form, cache: "no-store" });
    let body: ApiBody<T> | null = null;
    try { body = await response.json() as ApiBody<T>; } catch { body = null; }
    if (!response.ok) throw new Error(getRequestErrorMessage(body));
    if (!body || !("data" in body)) throw new Error("本地服务返回异常，请重新预览后重试。");
    return body.data;
  };

  const perform = async (action: NonNullable<typeof busy>, operation: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(action);
    setError(null);
    setNotice(null);
    try { await operation(); }
    catch (reason) { setError(errorMessage(reason, "操作暂时未完成，请检查本地服务或文件内容后重试。")); }
    finally { inFlight.current = false; setBusy(null); }
  };

  const readPreview = () => perform("preview", async () => {
    setPreview(null);
    setShowAllErrors(false);
    const result = file
      ? await upload<ImportPreview>("/api/imports/preview")
      : await api<ImportPreview>("/api/imports/preview", { method: "POST", body: JSON.stringify({ text, target }) });
    setPreview(result);
  });

  const commit = () => {
    if (!preview?.valid.length) return;
    return perform("commit", async () => {
      const result = file
        ? await upload<ImportBatch>("/api/imports/commit")
        : await api<ImportBatch>("/api/imports/commit", { method: "POST", body: JSON.stringify({ text, target, fileName: "manual.csv" }) });
      setBatches((previous) => [...previous, result]);
      setPreview(null);
      window.dispatchEvent(new Event("creator-base:import-change"));
      setNotice(`已写入 ${result.successRows} 行${result.failedRows ? `，${result.failedRows} 行待修正、未写入` : ""}${result.skippedRows ? `，跳过 ${result.skippedRows} 行` : ""}${result.duplicateRows ? `，${result.duplicateRows} 行重复，未再次计入` : ""}${result.conflictRows ? `，${result.conflictRows} 行与已有记录冲突，请到记录详情核对，未覆盖原数据` : ""}，可回滚本批次。`);
    });
  };

  const rollback = (batchId: string) => perform("rollback", async () => {
    await api("/api/imports/rollback", { method: "POST", body: JSON.stringify({ batchId }) });
    setBatches((previous) => previous.filter((item) => item.batchId !== batchId));
    setPreview(null);
    setNotice("本批次已回滚，相关导入记录已从经营库隐藏。");
    window.dispatchEvent(new Event("creator-base:import-change"));
  });

  return (
    <section className="module-panel">
      <header className="fw-dashboard-heading"><div><h1>数据导入与同步</h1><p className="fw-muted">选一种导入方式。先看预览，确认后才会保存。</p></div></header>
      <ReconciliationPanel />
      <div className="import-workflow" aria-busy={busy !== null}>
        <div className="import-workflow-heading"><div><strong>只导入一类记录</strong><p>支持飞书多维表格导出的 CSV / XLSX，也支持直接粘贴表格内容。</p></div></div>
        <div className="module-form">
          <label className="field-label" htmlFor="import-target">导入目标</label>
          <select id="import-target" aria-label="导入目标" disabled={busy !== null} value={target} onChange={(event) => { setTarget(event.target.value as typeof target); resetPreview(); }}>
            <option value="accounts">账号资产</option><option value="contents">内容库</option><option value="finance">收入管理</option>
          </select>
          <label className="field-label" htmlFor="import-file">上传 CSV 或 XLSX</label>
          <input ref={fileInput} id="import-file" aria-label="上传文件" type="file" accept=".csv,.xlsx" disabled={busy !== null} onChange={(event) => { setFile(event.target.files?.[0] ?? null); resetPreview(); }} />
          <button type="button" className="secondary-action" disabled={busy !== null || (!file && !text.trim())} onClick={() => { void readPreview(); }}>{busy === "preview" ? "正在预览…" : "预览数据"}</button>
          {preview ? <button type="button" className="primary-action" disabled={busy !== null || preview.valid.length === 0} onClick={() => { void commit(); }}>{busy === "commit" ? "正在写入…" : "确认写入"}</button> : null}
        </div>
        {file ? <div className="module-form"><span className="import-file-name">已选择：{file.name}</span><button type="button" className="secondary-action" disabled={busy !== null} onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = ""; resetPreview(); }}>改用粘贴内容</button></div> : null}
        <div className="field-mapping"><strong>第一行填写列名</strong>
          <p>{target === "accounts" ? "平台、账号" : target === "contents" ? "平台、账号、内容主题、发布时间" : "平台、账号、收入类型、收入金额、发布时间、结算状态"}</p>
        </div>
        {target === "finance" ? <p className="module-hint">未填写收支信息的作品不会作为收入导入。原表没有收入发生日期时使用发布时间，并写入备注；多选收入类型保留为一笔合并收入，不拆分金额。</p> : null}
        <textarea placeholder="在这里粘贴表格，请带上第一行列名" aria-label="CSV 内容" className="import-textarea" disabled={busy !== null || file !== null} value={text} onChange={(event) => { setText(event.target.value); resetPreview(); }} />
        {preview ? <div className="import-preview" aria-label="导入预览结果">
          <div className="import-preview-totals"><span>总行数 {preview.totalRows}</span><span className="success-text">可写入 {preview.valid.length}</span><span>跳过 {preview.skipped?.length ?? 0}</span><span className="error-text">待修正 {preview.errors.length}</span></div>
          <p className="module-hint">保存时会再次检查重复记录，已有内容不会被覆盖。</p>
          {preview.skipped?.length ? <p className="module-hint">已跳过空白占位行{target === "finance" ? "和没有收支信息的发布记录" : ""}，这些不属于格式错误。</p> : null}
          {preview.errors.length ? <p className="module-hint">确认时只写入已通过校验的行；下列待修正行不会写入。行号与原表一致。</p> : null}
          {(showAllErrors ? preview.errors : preview.errors.slice(0, 8)).map((item) => <p className="import-row-error" key={`${item.row}-${item.message}`}>第 {item.row} 行：{item.message}</p>)}
          {preview.errors.length > 8 ? <button type="button" className="secondary-action" onClick={() => setShowAllErrors((previous) => !previous)}>{showAllErrors ? "收起错误明细" : `展开全部 ${preview.errors.length} 行错误`}</button> : null}
        </div> : null}
        <ErrorNotice message={error} />
        {notice ? <p className="operations-notice" role="status">{notice}</p> : null}
        {batches.length ? <section className="module-table" aria-label="本次会话导入批次">
          {batches.map((batch, index) => <div className="module-row" key={batch.batchId}>
            <strong>导入批次 {index + 1}</strong><span>{batch.successRows} 行已写入</span>
            <button type="button" className="danger-action" disabled={busy !== null} onClick={() => { if (window.confirm("确认回滚本批次？后来编辑过的导入记录也会被移除，操作前将自动备份。")) void rollback(batch.batchId); }}>回滚本批次</button>
          </div>)}
        </section> : null}
      </div>
      <section className="connection-boundary" aria-label="平台连接方式">
        <header><div><p>平台接入状态</p><h2>平台数据如何进入</h2></div><span>只走官方路径</span></header>
        <div className="connection-guide-grid">{connectionGuides.map((guide) => <article key={guide.name}><span>{guide.state}</span><strong>{guide.name}</strong><p>{guide.detail}</p>{guide.requirements ? <details className="connection-requirements"><summary>查看{guide.name}接入条件</summary><p>{guide.requirements}</p><a href={guide.documentation} target="_blank" rel="noopener noreferrer">打开官方接口文档 ↗</a></details> : null}</article>)}</div>
        <p className="connection-boundary-note">仅使用官方授权或你主动导出的文件；不会读取浏览器 Cookie、模拟登录或绕过平台验证。</p>
      </section>
    </section>
  );
}
