import { validateContentInput, type ContentInput } from "../../../../lib/domain/content";
import { localJson, withLocalDatabase } from "../../../../lib/http/local-api";
import { assertSameOrigin } from "../../../../lib/http/same-origin";
import type { DatabaseClient, DatabaseStatement } from "../../../../lib/repositories/database";

export async function savePublications(request: Request, db?: DatabaseClient) {
  if (!db) return localJson({message:"本地库不可用。"},503);
  try { assertSameOrigin(request); } catch { return localJson({message:"请在工作台内保存。"},403); }
  try {
    const {rows,batchId} = await request.json() as {rows:ContentInput[];batchId:string};
    if (!Array.isArray(rows) || !rows.length || rows.length>100 || !/^[a-f0-9-]{36}$/.test(batchId)) throw new Error("请一次提交 1 至 100 条记录。");
    const atomic=db as DatabaseClient & {batch(s:DatabaseStatement[]):Promise<unknown[]>};
    const now=new Date().toISOString();
    const statements=rows.map((raw,i)=>{
      const r=validateContentInput(raw);
      // A missing/paused account triggers NOT NULL and rolls back the whole batch.
      return db.prepare(`INSERT INTO contents(id,account_id,title,content_type,stage,planned_at,published_at,created_at,updated_at,source)
        VALUES(?,(SELECT id FROM accounts WHERE id=? AND active=1 AND deleted_at IS NULL),?,?,?,?,?,?,?,'manual')`)
        .bind(batchId+"-"+i,r.accountId,r.title,r.contentType,r.stage,r.plannedAt,r.publishedAt,now,now);
    });
    await atomic.batch(statements);
    return localJson({count:rows.length},201);
  }catch(e){return localJson({message:e instanceof Error && /[\u3400-\u9fff]/.test(e.message)?e.message:"请核对账号状态及是否已保存此批次，刷新后再试。"},400);}
}
export function POST(request:Request){return withLocalDatabase(request,savePublications);}
