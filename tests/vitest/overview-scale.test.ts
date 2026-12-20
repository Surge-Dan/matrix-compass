import { expect, it } from "vitest";
import { createSqliteDatabase } from "../helpers/sqlite";
import { createOverviewResponse } from "../../app/api/overview/route";
import { buildOverview, type OverviewSource } from "../../lib/application/overview";

it("compares latest eligible readings with full history in SQLite", async () => {
  const {database,dispose}=createSqliteDatabase();
  try {
    const days=process.env.STUDIO_SCALE==="1"?365:3;
    await database.prepare("INSERT INTO accounts(id,platform,name,active,created_at,updated_at) VALUES ('a','wechat','test',1,'2020-01-01','2020-01-01')").run();
    await database.prepare(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<277)
      INSERT INTO contents(id,account_id,title,stage,published_at,created_at,updated_at)
      SELECT x,'a','test'||x,'published',?,'2020-01-01','2020-01-01' FROM n`).bind(new Date().toISOString()).run();
    await database.prepare(`WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x+1<?)
      INSERT INTO content_snapshots(id,content_id,captured_at,views,created_at)
      SELECT id||':'||x,id,strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||x||' days'),100+x,'2020' FROM n CROSS JOIN contents`).bind(days).run();
    await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,views,created_at) VALUES('future','1','2999-01-01T00:00:00.000Z',999,'2020')").run();
    await database.prepare("INSERT INTO content_snapshots(id,content_id,captured_at,views,created_at) SELECT 'tie',content_id,captured_at,555,'2020' FROM content_snapshots WHERE id='1:0'").run();
    const original=database.prepare.bind(database);
    for (const legacy of [true,false]) {
      database.prepare=sql=>original(legacy && sql.includes("FROM contents c JOIN content_snapshots")?"SELECT s.id,s.content_id AS contentId,s.captured_at AS capturedAt,s.views,s.likes,s.comments,s.saves,s.shares FROM content_snapshots s JOIN contents c ON c.id=s.content_id WHERE c.deleted_at IS NULL AND ? IS NOT NULL ORDER BY captured_at DESC":sql);
      const times:number[]=[];
      let size=0;
      for(let i=0;i<(days===365?6:1);i++){
        const start=performance.now();
        const response=await createOverviewResponse(new Request("http://localhost/api/overview"),database);
        const bytes=await response.arrayBuffer();
        size=bytes.byteLength;
        const source=JSON.parse(new TextDecoder().decode(bytes)).data as OverviewSource;
        const result=buildOverview(source,{range:"all",platform:"all",accountId:"all"});
        times.push(performance.now()-start);
        expect(result.views).toBe(27700);
        if(!legacy)expect(source.snapshots).toHaveLength(277);
        for(const range of ["7","30","90"] as const)expect(buildOverview(source,{range,platform:"all",accountId:"all"}).views).toBe(27700);
      }
      if(days===365)process.stdout.write(JSON.stringify({legacy,size,median:times.slice(1).sort((a,b)=>a-b)[2]})+"\n");
    }
  } finally {dispose();}
},30000);
