import { createPortableBackup } from "../backup/portable";
import { sha256Hex } from "../backup/manifest";
import { UNASSIGNED_ACCOUNT_NAME } from "../imports/attribution";
import type { AccountRecord } from "../repositories/accounts";
import type { DatabaseClient, DatabaseStatement } from "../repositories/database";

type Row = Record<string,string|number|null>;
type AtomicDatabase = DatabaseClient & { batch(statements:DatabaseStatement[]):Promise<{results:Row[]}[]> };

async function linkedRecords(db: AtomicDatabase, from: string) {
  const names=["contents","finance_entries","reviews"];
  const queries=names.map(name=>`SELECT * FROM ${name} WHERE account_id=? AND ${name==="reviews"?"1":"deleted_at IS NULL"} ORDER BY id`);
  const data=await db.batch(queries.map(q=>db.prepare(q).bind(from)));
  return { queries, data };
}

export async function accountReferences(db: DatabaseClient, from: string) {
  const { data } = await linkedRecords(db as AtomicDatabase, from);
  const [works, finance, reviews] = data.map(result => result.results);
  const titles = new Map(works.map(work => [work.id, work.title]));
  return {
    works: works.map(r => ({ id:r.id, title:r.title, date:r.published_at ?? r.planned_at })),
    finance: finance.map(r => ({
      id:r.id, title:titles.get(r.content_id) || r.note || r.counterparty || "",
      date:r.occurred_at, direction:r.direction, amount:r.amount_minor, currency:r.currency
    })),
    reviews: reviews.map(r => ({ id:r.id, title:r.title, date:r.reviewed_at ?? r.created_at }))
  };
}

export async function accountChange(db:DatabaseClient, current:AccountRecord, input:AccountRecord, target:AccountRecord|null, token?:string) {
  const atomic=db as AtomicDatabase;
  if (!atomic.batch) throw new Error("当前数据库不支持安全合并。");
  if (target && (current.id===target.id || target.status==="archived" || target.name===UNASSIGNED_ACCOUNT_NAME))
    throw new Error("请选择另一个有效的自有账号。");
  if (input.status==="archived") throw new Error("请先完成平台修改，再处理停用。");
  const from=current.id;
  const to=target?.id ?? from;
  const {queries,data}=await linkedRecords(atomic,from);
  const [works,finance,reviews]=data.map(d=>d.results);
  if (target && await db.prepare("SELECT 1 FROM contents a JOIN contents b ON a.external_id=b.external_id WHERE a.account_id=? AND b.account_id=? AND a.deleted_at IS NULL LIMIT 1").bind(from,to).first())
    throw new Error("两个账号存在相同作品编号，请先核对重复记录，未执行合并。");
  const proof=await sha256Hex(JSON.stringify([current,input,target,works,finance,reviews]));
  if (!token) return {token:proof,works:works.length,finance:finance.length,reviews:reviews.length};
  if (token!==proof) throw new Error("预览后记录有变动，请重新预览。");
  const {backup}=await createPortableBackup(db);
  if (Object.values(backup.tables).some(rows=>rows.length>20000) || new TextEncoder().encode(JSON.stringify(backup)).length>20*1024*1024)
    throw new Error("备份超过网页恢复上限，已停止修改。");
  const statements: DatabaseStatement[]=[];
  const now=new Date().toISOString();
  // A failing NOT NULL constraint rolls back the entire batch if the preview is stale.
  function guard(condition:string,...params:unknown[]) {
    statements.push(db.prepare("INSERT INTO accounts(id,platform,name,created_at,updated_at) SELECT NULL,'','','','' WHERE NOT ("+condition+")").bind(...params));
  }
  for(const a of target?[current,target]:[current]){
    const stored=backup.tables.accounts.find(r=>r.id===a.id);
    if (!stored || stored.deleted_at!==null || stored.updated_at!==a.updatedAt) throw new Error("账号已变化，请重新预览。");
    guard("EXISTS(SELECT 1 FROM accounts WHERE id=? AND deleted_at IS NULL AND updated_at=? AND version=?)",a.id,a.updatedAt,stored.version);
  }
  for (const [i,q] of queries.entries()) {
    const rows=data[i].results;
    guard(`(SELECT json_group_array(json_array(id,updated_at)) FROM (${q}))=?`,from,JSON.stringify(rows.map(r=>[r.id,r.updated_at])));
  }
  if(target){
    // Temporarily detach only the constraints that cross the ownership boundary.
    const links=JSON.stringify(finance.filter(r=>r.content_id!==null).map(r=>[r.id,r.content_id]));
    statements.push(
      db.prepare("UPDATE finance_entries SET content_id=NULL WHERE account_id=? AND deleted_at IS NULL AND content_id IS NOT NULL").bind(from),
      db.prepare("UPDATE reviews SET account_id=NULL WHERE account_id=? AND content_id IS NOT NULL").bind(from),
      db.prepare("UPDATE contents SET account_id=?,updated_at=?,version=version+1 WHERE account_id=? AND deleted_at IS NULL").bind(to,now,from),
      db.prepare("UPDATE finance_entries SET account_id=?,updated_at=?,version=version+1 WHERE account_id=? AND deleted_at IS NULL").bind(to,now,from),
      db.prepare("UPDATE finance_entries SET content_id=json_extract(j.value,'$[1]') FROM json_each(?) j WHERE finance_entries.id=json_extract(j.value,'$[0]')").bind(links),
      db.prepare("UPDATE reviews SET account_id=?,updated_at=? WHERE id IN (SELECT value FROM json_each(?))").bind(to,now,JSON.stringify(reviews.map(r=>r.id))),
      db.prepare("UPDATE account_aliases SET account_id=? WHERE account_id=?").bind(to,from),
      db.prepare("UPDATE imported_row_keys SET record_id=? WHERE target='accounts' AND record_id=?").bind(to,from),
      db.prepare("UPDATE accounts SET active=0,deleted_at=?,updated_at=?,version=version+1 WHERE id=?").bind(now,now,from),
      db.prepare("INSERT INTO account_aliases(id,platform,name,account_id) VALUES(?,?,?,?)").bind(crypto.randomUUID(),current.platform,current.name,to)
    );
  } else {
    statements.push(db.prepare("UPDATE accounts SET platform=?,name=?,active=?,positioning=?,cadence=?,topic_directions=?,monetization_paths=?,current_followers=?,updated_at=?,version=version+1 WHERE id=?")
      .bind(input.platform,input.name,Number(input.status==="active"),input.positioning??null,input.cadence??null,input.topicDirections??null,input.monetizationPaths??null,input.currentFollowers??null,now,from));
  }
  try {await atomic.batch(statements);} catch {throw new Error("账号或关联记录发生冲突，修改已撤销。请刷新后重新预览。");}
  return {id:to,changed:true};
}
