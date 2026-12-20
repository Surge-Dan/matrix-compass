"use client";

import { UNASSIGNED_ACCOUNT_NAME } from "../../lib/imports/attribution";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Ledger, QuickEntry, MonthGrid } from "./ledger";
import { chinaDate } from "../../lib/application/overview";

export type WorkspaceRow = { id: string; [key: string]: unknown };
export type Choices = ReadonlyArray<readonly [string, string]>;
export type WorkspaceField = { key: string; label: string; type?: "text" | "textarea" | "datetime-local" | "date" | "money" | "account" | "content" | "select"; required?: boolean; options?: Choices; initial?: string };
export type WorkspaceConfig = { endpoint: string; title: string; singular: string; description: string; fields: WorkspaceField[]; titleKey: string; statusKey: string; statuses: Choices; linked?: boolean; finance?: boolean; calendar?: boolean; detail?: (row: WorkspaceRow) => ReactNode };
type FinanceSummary = { totalIncomeMinor: number; totalExpenseMinor: number; settledIncomeMinor: number; pendingIncomeMinor: number; excludedCurrencies?: string[] };

export const platformChoices: Choices = [["wechat", "微信公众号"], ["xiaohongshu", "小红书"], ["douyin", "抖音"], ["kuaishou", "快手"], ["bilibili", "哔哩哔哩"]];
export const labelFor = (choices: Choices, value: unknown) => choices.find(([key]) => key === value)?.[1] ?? String(value ?? "—");
const errorText = (reason: unknown) => reason instanceof Error && /[\u3400-\u9fff]/.test(reason.message) ? reason.message : "操作失败，请检查本地服务后重试。";
export const formatYuan = (minor: unknown, currency = "CNY") => `${currency} ${(Number(minor ?? 0) / 100).toFixed(2)}`;

export async function workspaceApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...init?.headers } });
  let body: { data?: T & { message?: string }; error?: { message?: string } };
  try { body = await response.json(); } catch { throw new Error("本地服务返回异常，请稍后重试。"); }
  if (!response.ok) throw new Error(body.data?.message ?? body.error?.message ?? "操作失败，请检查填写内容后重试。");
  if (!("data" in body)) throw new Error("本地服务返回异常，请稍后重试。");
  return body.data as T;
}

export function localDate(value: unknown, dateOnly = false) {
  if (!value) return "";
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) return "";
  const part = (n: number) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
  return dateOnly ? day : `${day}T${part(date.getHours())}:${part(date.getMinutes())}`;
}
export function yuanToMinor(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error("金额请填写非负数字，最多两位小数。");
  const [yuan, cents = ""] = value.trim().split(".");
  const amount = Number(yuan) * 100 + Number(cents.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) throw new Error("金额超过可精确保存的范围。");
  return amount;
}
function initialValues(config: WorkspaceConfig, row: WorkspaceRow | null) {
  return Object.fromEntries(config.fields.map((field) => {
    const value = row?.[field.key];
    return [field.key, value === undefined || value === null ? field.initial ?? "" : field.type === "money" ? (Number(value) / 100).toFixed(2) : field.type === "date" || field.type === "datetime-local" ? localDate(value, field.type === "date") : String(value)];
  }));
}

type AccountLink = {
  id: string; title: string; date: string | null;
  direction?: string; amount?: number | null; currency?: string;
};
const groupsForDeletion = [["works","作品"],["finance","收支"],["reviews","复盘"]] as const;
type AccountLinks = Record<typeof groupsForDeletion[number][0], AccountLink[]>;

function AccountDeletion({ row, targets, busy, error, cancel, remove, preview }: {
  row: WorkspaceRow; targets: WorkspaceRow[]; busy: boolean; error: string;
  cancel(): void; remove(): void; preview(id: string): void;
}) {
  const [links, setLinks] = useState<AccountLinks | null>(null);
  const [failure, setFailure] = useState("");
  const [attempt, retry] = useState(0);
  const [destination, choose] = useState("");
  const heading = useId();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailure("");
    workspaceApi<AccountLinks>("/api/accounts?id=" + encodeURIComponent(row.id) + "&references=1", { signal })
      .then(result => {
        if (!groupsForDeletion.every(([key]) => Array.isArray(result?.[key]))) throw new Error("无法核对关联记录。");
        if (!signal.aborted) setLinks(result);
      })
      .catch(reason => { if (!signal.aborted) setFailure(errorText(reason)); });
    return () => controller.abort();
  }, [row.id, attempt]);

  const linked = links && groupsForDeletion.some(([key]) => links[key].length);
  return <section className="cw-confirm cw-account-delete" role="alertdialog" aria-labelledby={heading}>
    <h3 id={heading}>删除账号 · {labelFor(platformChoices,row.platform)} · {String(row.name)}</h3>
    {failure ? <p role="alert">{failure}</p> : !links ? <p role="status">正在核对关联记录…</p> : linked ? <>
      <p>以下记录仍属于这个账号，不能直接删除。若只是暂时不用，可以取消并停用账号。</p>
      {groupsForDeletion.map(([key, label]) => links[key].length ? (
        <details key={key} open={links[key].length <= 5}>
          <summary>{label}（{links[key].length}）</summary>
          <ul>{links[key].map(item => <li key={item.id}>
            {item.date && Number.isFinite(Date.parse(item.date)) && <time>{chinaDate(item.date)}</time>}
            {key === "finance" && <strong>{item.direction === "income" ? "收入" : "支出"} {item.amount == null ? "金额待补" : formatYuan(item.amount,item.currency)}</strong>}
            {item.title}
          </li>)}</ul>
        </details>
      ) : null)}
      {targets.length ? <label>全部转移到
        <select value={destination} disabled={busy} onChange={e => choose(e.target.value)}>
          <option value="">请选择接收账号</option>
          {targets.map(a => <option key={a.id} value={a.id}>{labelFor(platformChoices,a.platform)} · {String(a.name)}</option>)}
        </select>
      </label> : <p>需要转移时，请先新增接收账号。</p>}
      <p>确认合并后，原账号将移出列表。预览不会修改数据。</p>
    </> : <p>没有关联作品、收支或复盘。确认从列表移除这个账号？</p>}
    {error && <p className="cw-error" role="alert">{error}</p>}
    <div className="cw-actions">
      <button type="button" autoFocus disabled={busy} onClick={cancel}>取消删除</button>
      {failure && <button type="button" onClick={() => retry(n => n+1)}>重新检查</button>}
      {linked && targets.length > 0 && <button type="button" className="cw-primary" disabled={busy || !destination} onClick={() => preview(destination)}>预览转移</button>}
      {links && !linked && <button type="button" className="cw-danger" disabled={busy} onClick={remove}>确认删除</button>}
    </div>
  </section>;
}

function RecordEditor({ config, seed, row, accounts, contents, linksReady, onClose, onSaved }: { config: WorkspaceConfig; seed?:Record<string,string>; row: WorkspaceRow | null; accounts: WorkspaceRow[]; contents: WorkspaceRow[]; linksReady: boolean; onClose(): void; onSaved(message: string): Promise<void> }) {
  const [form, setForm] = useState(() => ({...initialValues(config, row), ...seed}));
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [error, setError] = useState(""); const [confirming, setConfirming] = useState(false);
  const [mergeInto,setMergeInto]=useState("");
  const [impact,setImpact]=useState<{token:string;works:number;finance:number;reviews:number}|null>(null);
  const accountEdit=config.endpoint==="accounts" && !!row;
  const changingOwner=accountEdit && (!!mergeInto || form.platform!==row?.platform);
  const dialog = useRef<HTMLDialogElement>(null); const uid = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); previous?.focus(); };
  }, []);
  const targets = accountEdit ? accounts.filter(a => a.id !== row.id && a.name !== UNASSIGNED_ACCOUNT_NAME && a.status !== "archived") : [];
  async function save(deleting = false, destination = mergeInto) {
    if (lock.current || (!deleting && !linksReady)) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const payload: Record<string, unknown> = {};
      const initial = initialValues(config, row);
      if (!deleting) {
        for (const field of config.fields) {
          if (row && form[field.key] === initial[field.key]) continue;
          const value = form[field.key];
          payload[field.key] = field.type === "money" ? yuanToMinor(value) : field.type === "date" || field.type === "datetime-local" ? value ? new Date(field.type === "date" ? `${value}T00:00:00` : value).toISOString() : null : value || (field.required ? "" : null);
        }
        if (config.finance && !row) payload.currency = "CNY";
      }
      if(!deleting && (changingOwner || destination) && row){
        const change=destination?{mergeInto:destination}:payload;
        const response=await workspaceApi<NonNullable<typeof impact>>("/api/accounts?id="+encodeURIComponent(row.id),{
          method:"PATCH",body:JSON.stringify({...change,...(impact?{token:impact.token}:{preview:true})})
        });
        if (!impact) {
          setImpact(response);
          if (destination) { setMergeInto(destination); setConfirming(false); }
          return;
        }
        await onSaved(mergeInto?"已备份并合并账号，关联记录已转移。":"已备份并更新平台。");
        onClose();return;
      }
      await workspaceApi(`/api/${config.endpoint}${row ? `?id=${encodeURIComponent(row.id)}` : ""}`, { method: deleting ? "DELETE" : row ? "PATCH" : "POST", ...(deleting ? {} : { body: JSON.stringify(payload) }) });
      await onSaved(deleting ? "删除成功。" : "保存成功。");
      onClose();
    } catch (reason) { setImpact(null); setError(errorText(reason)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} className="cw-dialog" aria-labelledby={`${uid}-heading`} onCancel={(event) => { event.preventDefault(); if (!lock.current) { if (confirming) setConfirming(false); else onClose(); } }}>
    <header className="cw-editor-header"><div><p className="cw-caption">{row ? "查看与编辑" : "创建记录"}</p><h2 id={`${uid}-heading`}>{row ? config.singular + "详情" : "新增" + config.singular}</h2></div><button type="button" aria-label="关闭详情" disabled={busy} onClick={onClose}>关闭</button></header>
    {confirming && accountEdit ? <AccountDeletion row={row} targets={targets} busy={busy} error={error}
      cancel={() => { setError(""); setConfirming(false); }} remove={() => void save(true)} preview={id => void save(false,id)}
    /> : <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {accountEdit && <label className="account-merge">账号操作
        <select value={mergeInto} disabled={busy||confirming||!!impact} onChange={e=>{setMergeInto(e.target.value);setError("");}}>
          <option value="">编辑当前账号</option>
          <optgroup label="合并到已有账号">
            {targets.map(a=>
              <option key={a.id} value={a.id}>合并到 · {labelFor(platformChoices,a.platform)} · {String(a.name)}</option>)}
          </optgroup>
        </select>
      </label>}
      {mergeInto && <p>合并后当前账号将移出列表。保留目标账号的资料和粉丝数，旧表仍可按原名导入。未保存的资料修改不会合并。</p>}
      <fieldset hidden={!!mergeInto} disabled={busy || confirming || !linksReady || !!mergeInto || !!impact} className="cw-fields">
        {config.fields.map((field) => {
          const id = `${uid}-${field.key}`;
          const choices: Choices | undefined = field.type === "account" ? accounts.filter(a=>config.endpoint!=="contents" || a.status==="active" || row?.accountId===a.id).map((a) => [a.id, `${a.name} · ${labelFor(platformChoices, a.platform)}`] as const) : field.type === "content" ? contents.filter((c) => !form.accountId || c.accountId === form.accountId).map((c) => [c.id, String(c.title)] as const) : field.options;
          const stale = choices && form[field.key] && !choices.some(([key]) => key === form[field.key]);
          const change = (value: string) => setForm((old) => ({ ...old, [field.key]: value, ...(field.key==="settlementStatus" && value==="settled"?{settledAmountMinor:old.amountMinor}:{}), ...(field.key === "accountId" && "contentId" in old ? { contentId: "" } : {}) }));
          return <div className={field.type === "textarea" ? "cw-field cw-field-wide" : "cw-field"} key={field.key}><label htmlFor={id}>{field.label}{field.required ? <span aria-hidden="true"> *</span> : null}</label>
            {choices ? <select id={id} aria-label={field.label} required={field.required} value={form[field.key]} onChange={(e) => change(e.target.value)}><option value="">{field.required ? "请选择" : "不关联 / 未设置"}</option>{stale ? <option value={form[field.key]}>原关联已不可用（请选择有效记录）</option> : null}{choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select> : field.type === "textarea" ? <textarea id={id} aria-label={field.label} rows={3} value={form[field.key]} required={field.required} onChange={(e) => change(e.target.value)} /> : <input id={id} aria-label={field.label} type={field.type === "datetime-local" || field.type === "date" ? field.type : "text"} inputMode={field.type === "money" ? "decimal" : undefined} value={form[field.key]} required={field.required} onChange={(e) => change(e.target.value)} />}
          </div>;
        })}
      </fieldset>
      {config.finance ? <p className="cw-caption">手工流水仅支持人民币 CNY。已结算金额按收入实收填写；取消的流水不计汇总。</p> : null}
      {error ? <p className="cw-error" role="alert">{error}</p> : null}
      {impact && <section className="cw-confirm" role="status">
        <strong>{labelFor(platformChoices,row?.platform)} · {String(row?.name)} → {mergeInto ? accounts.filter(a=>a.id===mergeInto).map(a=>labelFor(platformChoices,a.platform)+" · "+a.name).join("") : labelFor(platformChoices,form.platform)}</strong>
        <p>涉及 {impact.works} 条作品、{impact.finance} 笔收支、{impact.reviews} 条直接关联的复盘。历史平台统计会更新，金额不变。</p>
        <p>确认后先自动备份。合并不能一键撤销。</p>
        <button type="button" disabled={busy} onClick={()=>setImpact(null)}>返回修改</button>
      </section>}
      <footer className="cw-actions"><button className="cw-primary" type="submit" disabled={busy || confirming || !linksReady}>{busy ? changingOwner ? "正在处理…" : "正在保存…" : changingOwner ? impact ? mergeInto ? "备份并确认合并":"备份并修改平台" : "预览影响" : row ? "保存修改" : "创建记录"}</button>{row && !changingOwner ? <button className="cw-danger" type="button" disabled={busy || confirming} onClick={() => { setError(""); setConfirming(true); }}>删除记录</button> : null}</footer>
    </form>}
    {confirming && !accountEdit ? <section className="cw-confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${uid}-delete`}><h3 id={`${uid}-delete`}>确认删除这条{config.singular}？</h3><p>{config.endpoint === "reviews" || config.endpoint === "experiments" ? "删除后无法恢复，请确认已保留需要的内容。" : "记录将从当前列表移除。"}</p><div className="cw-actions"><button type="button" autoFocus disabled={busy} onClick={() => setConfirming(false)}>取消删除</button><button type="button" className="cw-danger" disabled={busy} onClick={() => void save(true)}>{busy ? "正在删除…" : "确认删除"}</button></div></section> : null}
    {row && config.detail && !confirming ? <div className="cw-extra">{config.detail(row)}</div> : null}
  </dialog>;
}

function MonthPicker({ value, onChange }: { value: string; onChange(value: string): void }) {
  const today = chinaDate(new Date()).slice(0, 7);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [year, setYear] = useState(Number((value || today).slice(0, 4)));
  function choose(next: string) {
    panel.current?.hidePopover();
    trigger.current?.focus();
    onChange(next);
  }
  return <div className="cw-month">
    日历月份
    <button type="button" aria-label="日历月份" ref={trigger} popoverTarget={id}
      onClick={() => setYear(Number((value || today).slice(0, 4)))}>
      {value ? value.replace("-", "年") + "月" : "全部月份"} <span aria-hidden="true" />
    </button>
    <div id={id} ref={panel} popover="auto" className="cw-month-panel" role="group" aria-label="选择月份">
      <header>
        <button type="button" disabled={year<=1000} aria-label="上一年" onClick={()=>setYear(year-1)}>‹</button>
        <strong aria-live="polite">{year}年</strong>
        <button type="button" disabled={year>=9999} aria-label="下一年" onClick={()=>setYear(year+1)}>›</button>
      </header>
      <div>{Array.from({length:12},(_,i)=>{
        const key = year + "-" + String(i+1).padStart(2,"0");
        return <button key={key} type="button" aria-pressed={value===key} onClick={()=>choose(key)}>{i+1}月</button>;
      })}</div>
      <footer><button type="button" onClick={()=>choose("")}>全部月份</button>
        <button type="button" onClick={()=>choose(today)}>本月</button></footer>
    </div>
  </div>;
}

export function RecordsManager({ config, incomeConfig }: { config: WorkspaceConfig; incomeConfig?:WorkspaceConfig }) {
  const [items, setItems] = useState<WorkspaceRow[]>([]); const [accounts, setAccounts] = useState<WorkspaceRow[]>([]); const [contents, setContents] = useState<WorkspaceRow[]>([]);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState<{ row: WorkspaceRow | null; seed?:Record<string,string>; income?:boolean } | null>(null);
  const [entries,setEntries]=useState<WorkspaceRow[]>([]);
  const [pending,setPending]=useState(false);
  const [sort,setSort]=useState("latest");
  const [missing,setMissing]=useState(false);
  const [search, setSearch] = useState(""); const [accountFilter, setAccountFilter] = useState(""); const [platform, setPlatform] = useState(""); const [status, setStatus] = useState(""); const [direction, setDirection] = useState(""); const [category, setCategory] = useState("");
  const [month, setMonth] = useState(() => localDate(new Date().toISOString(), true).slice(0, 7)); const [page, setPage] = useState(1);
  const [dayFilter, setDayFilter] = useState(""); const [scopeFilter, setScopeFilter] = useState("");
  const endpoint = config.endpoint; const linked = Boolean(config.linked); const finance = Boolean(config.finance);
  const [linksReady, setLinksReady] = useState(!linked);
  const active = useRef(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (message?: string) => {
    if (!active.current) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    const current = () => active.current && request.current === controller && !controller.signal.aborted;
    setLoading(true); setLinksReady(!linked);
    const urls = [...new Set([`/api/${endpoint}`, ...(linked ? ["/api/accounts", "/api/contents"] : []), ...(endpoint==="contents"?["/api/finance"]:endpoint==="accounts"?["/api/contents"]:[])])];
    const results = await Promise.allSettled(urls.map((url) => workspaceApi<unknown>(url, { signal: controller.signal })));
    if (!current()) return;
    setLoading(false);
    if (message) setNotice(message);
    const main = results[0];
    const failedDependency = results.slice(1).find((result): result is PromiseRejectedResult => result.status === "rejected");
    const dependencyFailed = Boolean(failedDependency);
    setLinksReady(!linked || !dependencyFailed && main.status === "fulfilled");
    setError(main.status === "rejected" ? errorText(main.reason) : failedDependency ? `${errorText(failedDependency.reason)} 关联账号或作品读取失败，已有记录仍可查看；请重试读取后再保存。` : "");
    if (linked || endpoint==="accounts") {
      const accountResult = results[urls.indexOf("/api/accounts")];
      const contentResult = results[urls.indexOf("/api/contents")];
      if (accountResult?.status === "fulfilled") setAccounts(accountResult.value as WorkspaceRow[]);
      if (contentResult?.status === "fulfilled") setContents(contentResult.value as WorkspaceRow[]);
    }
    if (endpoint==="contents"){
      const f=results[urls.indexOf("/api/finance")];
      if(f.status==="fulfilled")setEntries((f.value as {entries:WorkspaceRow[]}).entries ?? []);
    }
    if (main.status === "rejected") return;
    const response = main.value as WorkspaceRow[] | { entries: WorkspaceRow[]; summary: FinanceSummary };
    setItems(finance ? (response as { entries: WorkspaceRow[] }).entries : response as WorkspaceRow[]);
    if (endpoint === "contents") {
      // Consume once even when the selected work was deleted between navigation and loading.
      try {
        const selected = sessionStorage.getItem("creator-base:open-content");
        sessionStorage.removeItem("creator-base:open-content");
        const dateSelection = sessionStorage.getItem("creator-base:content-date");
        sessionStorage.removeItem("creator-base:content-date");
        if (dateSelection) {
          const selection = JSON.parse(dateSelection);
          if (typeof selection.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(selection.date)) {
            setDayFilter(selection.date); setStatus("published"); setPage(1);
            setPlatform(selection.platform === "all" ? "" : selection.platform || "");
            setAccountFilter(selection.accountId === "all" ? "" : selection.accountId || "");
            setScopeFilter(selection.scope || "all");
          }
        }
        if (selected) {
          const row = (response as WorkspaceRow[]).find((entry) => entry.id === selected);
          if (row) { setNotice(""); setEditor({ row }); }
        }
      } catch { /* Record browsing still works when browser storage is unavailable. */ }
    }
    if (finance) {
      try { if(sessionStorage.getItem("creator-base:due")){setPending(true);sessionStorage.removeItem("creator-base:due");} } catch { /* Optional shortcut. */ }
    }
    if (finance) setSummary((response as { summary: FinanceSummary }).summary);
  }, [endpoint, linked, finance]);
  useEffect(() => { active.current = true; const timer = window.setTimeout(() => { void load(); }, 0); return () => { active.current = false; request.current?.abort(); window.clearTimeout(timer); }; }, [load]);
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const byContent=new Map<string,WorkspaceRow[]>();
  for(const f of entries)if(f.direction==="income" && f.settlementStatus!=="cancelled" && f.contentId) {
    const key=String(f.contentId); byContent.set(key,[...(byContent.get(key)??[]),f]);
  }
  const titles=new Map((endpoint==="contents"?items:contents).map(c=>[c.id,c.title]));
  const query = search.trim().toLocaleLowerCase();
  const unassigned=endpoint==="accounts"?items.filter(a=>a.name===UNASSIGNED_ACCOUNT_NAME):[];
  const filtered = items.filter((item) => {
    if(endpoint==="accounts" && item.name===UNASSIGNED_ACCOUNT_NAME) return false;
    const account = endpoint === "accounts" ? item : accountMap.get(String(item.accountId));
    if(pending && (item.direction!=="income" || item.settlementStatus==="cancelled" || Number(item.amountMinor)<=Number(item.settledAmountMinor)))return false;
    if(missing && (!String(item.tags).includes("金额待补") || byContent.has(item.id)))return false;
    const text = query && [titles.get(String(item.contentId)),item.serial,item.contentType,item[config.titleKey], item.note, item.counterparty, item.category, account?.name, labelFor(platformChoices, account?.platform)].join(" ").toLocaleLowerCase();
    const timestamp = item.publishedAt ?? item.plannedAt;
    const date = (dayFilter || config.calendar) && timestamp && Number.isFinite(Date.parse(String(timestamp))) ? chinaDate(String(timestamp)) : "";
    const isExternal = account?.name === "外部供稿 · 待归属";
    return text.includes(query) && (!dayFilter || date === dayFilter) && (scopeFilter === "owned" ? !isExternal : scopeFilter === "external" ? isExternal : true) && (!accountFilter || item.accountId === accountFilter) && (!platform || account?.platform === platform) && (!status || (dayFilter && status === "published" ? ["published", "reviewed", "archived"].includes(String(item[config.statusKey])) : item[config.statusKey] === status)) && (!direction || item.direction === direction) && (!category || item.category === category) && (!config.calendar || !month || date.startsWith(month));
  });
  if(sort==="old")filtered.reverse();
  if(sort==="account")filtered.sort((a,b)=>String(accountMap.get(String(a.accountId))?.name).localeCompare(String(accountMap.get(String(b.accountId))?.name),"zh") || String(a.accountId).localeCompare(String(b.accountId)));
  if(sort==="serial")filtered.sort((a,b)=>Number(b.serial??0)-Number(a.serial??0));
  const pages = Math.max(1, Math.ceil(filtered.length / 12)); const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * 12, currentPage * 12);
  const groups = config.calendar ? filtered.reduce<Record<string, WorkspaceRow[]>>((out, row) => { const date = localDate(row.publishedAt ?? row.plannedAt, true) || "日期待补录"; (out[date] ??= []).push(row); return out; }, {}) : {};
  const filter = (update: (value: string) => void, value: string) => { update(value); setPage(1); };
  const open = (row: WorkspaceRow | null) => { setNotice(""); setEditor({ row }); };
  function recordButton(row: WorkspaceRow) {
    const account = endpoint === "accounts" ? row : accountMap.get(String(row.accountId));
    const heading = finance ? `${row.direction === "expense" ? "支出" : "收入"} ${formatYuan(row.amountMinor, String(row.currency ?? "CNY"))}` : String(row[config.titleKey]);
    return <button type="button" className="cw-record" key={row.id} aria-label={`查看${config.singular} ${heading}`} onClick={() => open(row)}><span className="cw-record-title">{heading}</span><span>{account ? `${account.name} · ${labelFor(platformChoices, account.platform)}` : "未关联账号"}</span><span>{labelFor(config.statuses, row[config.statusKey])}</span>{endpoint === "contents" ? <span>{localDate(row.publishedAt ?? row.plannedAt).replace("T", " ") || "日期待补录"}</span> : null}{finance ? <span>{localDate(row.occurredAt, true)} · {row.counterparty ? String(row.counterparty) : "未填对方"}</span> : null}</button>;
  }
  return <section className="cw-workspace" aria-label={config.title}>
    <header className="cw-header"><div><h1>{config.title}</h1><p>{config.description}</p></div><button type="button" className="cw-primary" disabled={loading} onClick={() => open(null)}>新增{config.singular}</button></header>
    {endpoint==="contents" && !config.calendar && linksReady && !loading ? <QuickEntry accounts={accounts} onDone={async message=>{setPage(1);await load(message);}}/>:null}
    {summary ? <><div className="cw-summary">{([["收入", summary.totalIncomeMinor], ["支出", summary.totalExpenseMinor], ["已结算", summary.settledIncomeMinor], ["待结算", summary.pendingIncomeMinor]] as const).map(([label, amount]) => <article key={label}><span>{label}（元）</span><strong>{formatYuan(amount)}</strong></article>)}</div>{summary.excludedCurrencies?.length ? <p className="cw-error" role="alert">以下币种未计入人民币汇总：{summary.excludedCurrencies.join("、")}。请按原币种核对，不能混加。</p> : null}</> : null}
    <div className="cw-filters"><label>搜索{config.singular}<input value={search} onChange={(e) => filter(setSearch, e.target.value)} placeholder="名称、账号或备注" /></label>
      {endpoint === "contents" ? <label>发布日期<input type="date" value={dayFilter} onChange={(e) => { filter(setDayFilter, e.target.value); if(config.calendar && e.target.value) setMonth(e.target.value.slice(0,7)); }} /></label> : null}
      {scopeFilter && scopeFilter !== "all" ? <button type="button" onClick={() => setScopeFilter("all")}>清除{scopeFilter === "external" ? "外部供稿" : "自有账号"}范围</button> : null}
      {linked ? <label>筛选账号<select value={accountFilter} onChange={(e) => filter(setAccountFilter, e.target.value)}><option value="">全部账号</option>{accounts.map((a) => <option key={a.id} value={a.id}>{String(a.name)} · {labelFor(platformChoices,a.platform)}</option>)}</select></label> : null}
      {endpoint === "accounts" || linked ? <label>筛选平台<select value={platform} onChange={(e) => filter(setPlatform, e.target.value)}><option value="">全部平台</option>{platformChoices.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label> : null}
      <label>筛选状态<select value={status} onChange={(e) => filter(setStatus, e.target.value)}><option value="">全部状态</option>{config.statuses.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
      {finance ? <><label>筛选收支<select value={direction} onChange={(e) => filter(setDirection, e.target.value)}><option value="">全部收支</option><option value="income">收入</option><option value="expense">支出</option></select></label><label>筛选类别<select value={category} onChange={(e) => filter(setCategory, e.target.value)}><option value="">全部类别</option>{config.fields.find((f) => f.key === "category")?.options?.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></> : null}
      {config.calendar ? <MonthPicker value={month} onChange={next=>{setMonth(next);setDayFilter("");}} /> : null}
      {linked && !config.calendar?<label>排序<select value={sort} onChange={e=>filter(setSort,e.target.value)}><option value="latest">最新优先</option><option value="old">最早优先</option><option value="account">按账号分组</option>{!finance?<option value="serial">发布序号</option>:null}</select></label>:null}
      {finance?<button type="button" aria-pressed={pending} onClick={()=>{setPending(!pending);setDirection("");setStatus("");setPage(1);}}>仅看待收款</button>:null}
      {endpoint==="contents"&&!config.calendar?<button type="button" aria-pressed={missing} onClick={()=>{setMissing(!missing);setPage(1);}}>金额待补</button>:null}
    </div>
    {error ? <div className="cw-error" role="alert">{error}<button type="button" onClick={() => { void load(); }}>重试读取</button></div> : null}
    {notice ? <p className="cw-notice" role="status">{notice}</p> : null}
    {loading ? <p className="cw-empty" role="status">正在读取记录…</p> : config.calendar && month ? <MonthGrid month={month} groups={groups} open={open} add={day=>setEditor({row:null,seed:{plannedAt:day+"T09:00",stage:"scheduled"}})} reload={load}/> : filtered.length === 0 ? <p className="cw-empty">暂无匹配记录，可调整筛选或新增{config.singular}。</p> : config.calendar ? <div className="cw-calendar">{Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => <section key={date}><h2>{date}</h2>{rows.map(recordButton)}</section>)}</div> : endpoint==="reviews" || endpoint==="experiments" ? <div className="cw-list">{visible.map(recordButton)}</div> : <Ledger config={config} rows={visible} accounts={accountMap} titles={titles} income={byContent} open={open}
      works={contents} grouped={sort==="account"} duplicate={r=>setEditor({row:null,seed:{title:String(r.title),contentType:String(r.contentType??""),accountId:accountMap.get(String(r.accountId))?.status==="active"?String(r.accountId):"",stage:"published",publishedAt:localDate(new Date())}})}
      ready={linksReady} update={row=>setItems(old=>old.map(r=>r.id===row.id?row:r))}
      collect={(c,f)=>setEditor({row:f??null,income:true,seed:f?undefined:{accountId:String(c.accountId),contentId:c.id,occurredAt:chinaDate(String(c.publishedAt??c.plannedAt)),category:String(c.tags).includes("带货")&&!String(c.tags).includes("约稿")?"affiliate":"brand-deal"}})}
      reload={load}/>}
    {!config.calendar ? <nav className="cw-pagination" aria-label={`${config.singular}分页`}><span>共 {filtered.length} 条 · 第 {currentPage} / {pages} 页</span><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button><button type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>下一页</button></nav> : null}
    {unassigned.length>0 && <aside className="cw-caption">系统分类 · 外部供稿与待归属（{unassigned.map(a=>labelFor(platformChoices,a.platform)).join("、")}）。单独记账，不计入自有账号。</aside>}
    {editor ? <RecordEditor key={editor.row?.id ?? "new"} config={editor.income && incomeConfig ? incomeConfig : config} seed={editor.seed} row={editor.row} accounts={accounts} contents={contents} linksReady={linksReady} onClose={() => setEditor(null)} onSaved={async (message) => { await load(message); }} /> : null}
  </section>;
}
