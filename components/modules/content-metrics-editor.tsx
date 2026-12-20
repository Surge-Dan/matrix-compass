"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { METRIC_KEYS, type MetricSnapshot } from "../../lib/domain/metrics";
import { readApiData, safeClientError } from "../../lib/http/client";

const labels = { views: "阅读 / 播放", likes: "点赞", comments: "评论", saves: "收藏", shares: "分享" };
const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export function ContentMetricsEditor({ contentId }: { contentId: string }) {
  const [rows, setRows] = useState<MetricSnapshot[]>([]);
  const [date, setDate] = useState(localNow);
  const [values, setValues] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const load = useCallback(async () => {
    const response = await fetch(`/api/metrics?contentId=${encodeURIComponent(contentId)}`, { cache: "no-store" });
    setRows(await readApiData<MetricSnapshot[]>(response));
  }, [contentId]);
  useEffect(() => { let cancelled = false; void Promise.resolve().then(() => { if (!cancelled) return load(); }).catch((reason) => { if (!cancelled) setError(safeClientError(reason)); }); return () => { cancelled = true; }; }, [load]);
  async function save() {
    if (lock.current) return; lock.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (!date || !Number.isFinite(Date.parse(date))) throw new Error("请填写采集时间。");
      const response = await fetch("/api/metrics", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contentId, capturedAt: new Date(date).toISOString(), ...Object.fromEntries(METRIC_KEYS.map((key) => [key, values[key] === undefined || values[key] === "" ? null : Number(values[key])])) }) });
      await readApiData(response);
      await load(); setValues({}); setMessage("表现快照已保存，首页将使用最新快照。");
    } catch (reason) { setError(safeClientError(reason)); }
    finally { lock.current = false; setBusy(false); }
  }
  async function remove(id: string) {
    if (lock.current || !window.confirm("确认删除这条表现快照？作品不会被删除。")) return;
    lock.current = true; setBusy(true); setError(""); setMessage("");
    try { const response = await fetch(`/api/metrics?id=${encodeURIComponent(id)}`, { method: "DELETE" }); await readApiData(response); await load(); setMessage("快照已删除。"); }
    catch (reason) { setError(safeClientError(reason)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="fw-metrics-editor" aria-label="作品表现数据"><h3>作品表现数据</h3><p className="fw-muted">记录采集时看到的累计值。未知项留空，不会自动补零；首页按每篇作品最新快照汇总。</p>
    <fieldset disabled={busy} className="fw-form-grid"><legend className="sr-only">补录表现快照</legend><label>采集时间<input type="datetime-local" aria-label="表现采集时间" value={date} onChange={(event) => setDate(event.target.value)} /></label>{METRIC_KEYS.map((key) => <label key={key}>{labels[key]}<input type="number" min="0" step="1" aria-label={labels[key]} value={values[key] ?? ""} onChange={(event) => setValues({ ...values, [key]: event.target.value })} /></label>)}<button type="button" className="primary-action" onClick={() => void save()}>{busy ? "正在保存…" : "保存表现快照"}</button></fieldset>
    {error ? <p role="alert" className="module-error">{error}</p> : null}{message ? <p role="status">{message}</p> : null}
    {rows.length ? <ul className="fw-snapshot-list">{rows.map((row) => <li key={row.id}><time>{new Date(row.capturedAt).toLocaleString("zh-CN")}</time><span>{METRIC_KEYS.map((key) => `${labels[key]} ${row[key] ?? "—"}`).join(" · ")}</span><button type="button" className="text-button" disabled={busy} onClick={() => void remove(row.id)}>删除快照</button></li>)}</ul> : <p className="fw-muted">尚无表现快照，可先补录一项阅读或播放数据。</p>}</section>;
}
