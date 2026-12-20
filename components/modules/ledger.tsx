"use client";
import { Fragment, useRef, useState } from "react";
import { chinaDate } from "../../lib/application/overview";
import { labelFor, localDate, platformChoices, workspaceApi, type WorkspaceConfig, type WorkspaceRow as Row } from "./workspace-shared";

const yuan=(amount:unknown)=>"¥"+(Number(amount)/100).toLocaleString("zh-CN",{minimumFractionDigits:2});
const message=(e:unknown)=>e instanceof Error && /[\u3400-\u9fff]/.test(e.message)?e.message:"未能保存，请检查本地服务。";
const accountName=(a?:Row)=>a?labelFor(platformChoices,a.platform)+" · "+a.name:"未关联";
type Reload=(message?:string)=>Promise<void>;

export function QuickEntry({accounts,onDone}:{accounts:Row[];onDone:Reload}){
  const [selected,setSelected]=useState<string[]>([]);
  const [value,setValue]=useState("");
  const [kind,setKind]=useState("");
  const [time,setTime]=useState(()=>localDate(new Date()));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const key=useRef("");
  const available=accounts.filter(a=>a.status==="active");
  const lines=value.split(/\r?\n/).filter(s=>s.trim());
  async function save(){
    if(busy)return;
    setError("");setBusy(true);
    try{
      if(!selected.length || !lines.length)throw Error("请选择账号并填写标题。");
      const rows=lines.flatMap((line,i)=>{
        const [title,category,date,...extra]=line.split("\t").map(s=>s.trim());
        if(!title || extra.length)throw Error("第 "+(i+1)+" 行请按标题、类型、日期排列。");
        const text=date?date.replaceAll("/","-").replace(" ","T"):time;
        if(!/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(text))throw Error("第 "+(i+1)+" 行日期请使用 2026-01-01 格式。");
        const stamp=(text.includes("T")?text:text+"T00:00")+":00+08:00";
        const scheduled=Date.parse(stamp)>Date.now();
        return selected.map(accountId=>({title,accountId,contentType:category||kind,stage:scheduled?"scheduled":"published",[scheduled?"plannedAt":"publishedAt"]:stamp}));
      });
      key.current ||= crypto.randomUUID();
      await workspaceApi("/api/contents/batch",{method:"POST",body:JSON.stringify({batchId:key.current,rows})});
      await onDone("已保存 "+rows.length+" 条记录，未来时间已排期。");
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  return <details className="lg-quick"><summary>＋ 快速登记　<span>一稿多发 · 批量粘贴</span></summary>
    <fieldset disabled={busy}><div className="lg-checks">{available.map(a=><label key={a.id}><input type="checkbox" checked={selected.includes(a.id)} onChange={e=>setSelected(e.target.checked?[...selected,a.id]:selected.filter(id=>id!==a.id))}/>{accountName(a)}</label>)}</div>
    <textarea rows={3} aria-label="快速登记标题" placeholder="每行一篇。可直接粘贴三列：标题、类型、日期（年-月-日）" value={value} onChange={e=>setValue(e.target.value)}/>
    <div className="lg-options"><input aria-label="默认类型" placeholder="默认类型（可选）" value={kind} onChange={e=>setKind(e.target.value)}/><input aria-label="默认时间" type="datetime-local" value={time} onChange={e=>setTime(e.target.value)}/><button type="button" className="cw-primary" onClick={save}>保存 {selected.length*lines.length} 条</button></div>
    <small>每篇登记到所有勾选账号，未来时间自动排期。最多 100 条。</small>
    {error?<p role="alert" className="cw-error">{error}</p>:null}</fieldset></details>;
}

type Props={works:Row[];grouped:boolean;duplicate:(r:Row)=>void;config:WorkspaceConfig;rows:Row[];accounts:Map<string,Row>;titles:Map<string,unknown>;income:Map<string,Row[]>;open:(row:Row)=>void;collect:(c:Row,f?:Row)=>void;ready:boolean;update:(row:Row)=>void;reload:Reload};
function Publication({row,props}:{row:Row;props:Props}){
  const {accounts,income,collect,config,open,update,ready}=props;
  const [draft,setDraft]=useState<Record<string,string>>({});
  const [error,setError]=useState<Record<string,string>>({});
  const [count,setCount]=useState(0);
  const queue=useRef(Promise.resolve());
  const tick=useRef<Record<string,number>>({});
  const entries=income.get(row.id)??[];
  const field=row.publishedAt?"publishedAt":"plannedAt";
  function save(k:string,v:string){
    const n=tick.current[k]=(tick.current[k]??0)+1;
    setCount(x=>x+1);
    queue.current=queue.current.then(async()=>{
      try{
        const payload:Record<string,unknown>={[k]:k===field&&v?new Date(v).toISOString():v||null};
        if(k==="stage"&&v==="published"&&!row.publishedAt)payload.publishedAt=new Date().toISOString();
        const result=await workspaceApi<Row>("/api/contents?id="+encodeURIComponent(row.id),{method:"PATCH",body:JSON.stringify(payload),keepalive:true});
        update(result);
        if(tick.current[k]===n){
          setDraft(old=>{if(old[k]!==v)return old;const next={...old};delete next[k];return next;});
          setError(old=>{const next={...old};delete next[k];return next;});
        }
      }catch(e){if(tick.current[k]===n)setError(old=>({...old,[k]:message(e)}));}
      finally{setCount(x=>x-1);}
    });
  }
  function cell(k:string,label:string,type="text"){
    const original=k===field?localDate(row[k]):String(row[k]??"");
    return <input disabled={!ready} aria-label={label+" · "+row.title} type={type} value={draft[k]??original}
      onChange={e=>setDraft({...draft,[k]:e.target.value})} onBlur={e=>{if(e.target.value!==original||error[k])save(k,e.target.value);}}
      onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)e.currentTarget.blur();}}/>;
  }
  return <tr>
    <td><button aria-label={"查看内容 "+row.title} onClick={()=>open(row)} disabled={!!count}>{String(row.serial??"详情")}</button></td>
    <td><select aria-label={"发布账号 · "+row.title} disabled={!ready||!!count} value={String(row.accountId)} onChange={e=>save("accountId",e.target.value)}>{Array.from(accounts.values()).filter(a=>a.status==="active" || a.id===row.accountId).map(a=><option key={a.id} value={a.id}>{accountName(a)}</option>)}</select></td>
    <td title={String(row.title)}>{cell("title","标题")}
      {count?<small>保存中…</small>:null}{Object.entries(error).map(([k,v])=><div role="alert" className="cw-error" key={k}>{v}{draft[k]!==undefined?<button onClick={()=>save(k,draft[k])}>重试</button>:null}</div>)}</td>
    <td>{cell(field,"时间","datetime-local")}</td><td>{cell("contentType","类型")}</td>
    <td><select aria-label={"状态 · "+row.title} disabled={!ready||!!count} value={String(row.stage)} onChange={e=>save("stage",e.target.value)}>{config.statuses.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></td>
    <td>{entries.map(f=><button key={f.id} disabled={!ready||!!count} onClick={()=>collect(row,f)}>{yuan(f.amountMinor)}</button>)}<button disabled={!ready||!!count} onClick={()=>collect(row)}>{entries.length?"+ 收入":String(row.tags).includes("金额待补")?"金额待补":"记收入"}</button>
    {!entries.length&&String(row.tags).includes("金额待补")?<small>{String(row.tags).replace(/[\[\]"]/g,"").replace("金额待补,","")}</small>:null}</td>
    <td><button disabled={!ready||!!count} onClick={()=>props.duplicate(row)}>复制</button></td>
  </tr>;
}
export function Ledger(props:Props){
  const {config,rows,open,titles,accounts}=props;
  const [changing,setChanging]=useState("");
  const [failure,setFailure]=useState("");
  async function toggle(row:Row) {
    if(changing) return;
    setChanging(row.id);setFailure("");
    try {
      const status=row.status==="active"?"paused":"active";
      await workspaceApi("/api/accounts?id="+encodeURIComponent(row.id),{method:"PATCH",body:JSON.stringify({status})});
      await props.reload(status==="paused"?"已停用，历史记录和收入已保留。":"账号已恢复。");
    } catch(e){setFailure(message(e));} finally{setChanging("");}
  }
  const profile=config.endpoint==="accounts";
  const today=chinaDate(new Date());
  const monday=new Date(today);
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const start=monday.toISOString().slice(0,10);
  function progress(r:Row){
    const goal=String(r.cadence).match(/每周([一二三四五六七1-7])更/)?.[1];
    const n=props.works.filter(c=>c.accountId===r.id&&c.publishedAt&&chinaDate(String(c.publishedAt))>=start&&chinaDate(String(c.publishedAt))<=today).length;
    return goal?n+" / "+(Number(goal)||"一二三四五六七".indexOf(goal)+1):n+" 篇";
  }
  const [hidden,setHidden]=useState<number[]>([]);
  const headers=profile?["账号","本周发布","定位","发布规则","选题方向","变现路径","粉丝量","状态"]:config.finance?["作品 / 备注","账号","类别","金额","已结算","未结算","状态","预计到账"]:["详情","平台与账号","内容主题","发布 / 计划时间","类型","状态","收入","操作"];
  return <>{failure?<p role="alert">{failure}</p>:null}<details className="lg-columns"><summary>显示列</summary><div className="lg-checks">{headers.map((h,i)=>i===0||config.endpoint==="contents"&&i===2?null:<label key={h}><input type="checkbox" checked={!hidden.includes(i)} onChange={()=>setHidden(old=>old.includes(i)?old.filter(k=>k!==i):[...old,i])}/>{h}</label>)}</div></details>
  <div className="lg-scroll"><table className={[config.endpoint==="contents"?"lg-edit":"",...hidden.map(i=>"lg-hide-"+i)].join(" ")}><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}{profile?<th className="account-actions">操作</th>:null}</tr></thead><tbody>
    {rows.map((r,i)=><Fragment key={r.id}>{props.grouped && (!i || rows[i-1].accountId!==r.accountId)?<tr className="lg-group"><th colSpan={headers.length-hidden.length}>{accountName(accounts.get(String(r.accountId)))}</th></tr>:null}{profile?<tr key={r.id}><td><button aria-label={"查看账号 "+r.name} onClick={()=>open(r)}>{accountName(r)}</button></td><td>{progress(r)}</td>{["positioning","cadence","topicDirections","monetizationPaths","currentFollowers"].map(k=><td key={k}>{String(r[k]??"—")}</td>)}<td><span className="ledger-status" data-state={String(r.status)}>{labelFor(config.statuses,r.status)}</span></td>
      <td className="account-actions"><button type="button" onClick={()=>open(r)}>编辑</button>
        <button type="button" disabled={!!changing} onClick={()=>void toggle(r)}>{r.status==="active"?"停用":"恢复"}</button>
      </td></tr>:config.finance?
      <tr key={r.id}><td><button aria-label={"查看流水 "+r.note+" "+r.amountMinor} onClick={()=>open(r)}>{String(titles.get(String(r.contentId))||r.note||"独立流水")}</button><small>{localDate(r.occurredAt,true)}</small></td><td>{accountName(accounts.get(String(r.accountId)))}</td>
      <td>{labelFor(config.fields.find(f=>f.key==="category")?.options??[],r.category)}</td>
      <td>{r.direction==="expense"?"−":""}{yuan(r.amountMinor)}</td><td>{yuan(r.settledAmountMinor)}</td><td>{r.settlementStatus==="cancelled"?"—":yuan(Number(r.amountMinor)-Number(r.settledAmountMinor))}</td><td><span className="ledger-status" data-state={String(r.settlementStatus)}>{labelFor(config.statuses,r.settlementStatus)}</span></td><td>{localDate(r.expectedSettlementAt,true)||"—"}</td></tr>:
      <Publication row={r} key={r.id} props={props}/>}</Fragment>)}
    </tbody></table></div></>;
}

export function MonthGrid({month,groups,open,add,reload}:{month:string;groups:Record<string,Row[]>;open:(r:Row)=>void;add:(s:string)=>void;reload:Reload}){
  const [error,setError]=useState("");
  const first=new Date(month+"-01T12:00:00");
  const offset=(first.getDay()+6)%7;
  const days=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
  async function move(id:string,date:string){
    const row=Object.values(groups).flat().find(r=>r.id===id);
    if(!row||row.publishedAt||!row.plannedAt)return;
    try{
      await workspaceApi("/api/contents?id="+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({plannedAt:new Date(date+localDate(row.plannedAt).slice(10)).toISOString()})});
      await reload("排期已更新。");
    }catch(e){setError(message(e));}
  }
  return <>{error?<p role="alert">{error}</p>:null}<div className="lg-month">{"一二三四五六日".split("").map(d=><strong key={d}>周{d}</strong>)}
    {Array.from({length:days},(_,i)=>{
      const date=month+"-"+String(i+1).padStart(2,"0");
      return <section key={date} style={i===0?{gridColumnStart:offset+1}:undefined} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void move(e.dataTransfer.getData("application/x-publication"),date);}}>
      <button aria-label={date+" 新增排期"} onClick={()=>add(date)}>{i+1} ＋</button>
      {groups[date]?.map(r=><button key={r.id} title={String(r.title)} aria-label={"查看内容 "+r.title} draggable={!r.publishedAt} onDragStart={e=>e.dataTransfer.setData("application/x-publication",r.id)} onClick={()=>open(r)} data-published={!!r.publishedAt}>{r.publishedAt?"✓ ":date<chinaDate(new Date())?"逾期 · ":"计划 · "}{String(r.title)}</button>)}</section>;
    })}</div></>;
}
