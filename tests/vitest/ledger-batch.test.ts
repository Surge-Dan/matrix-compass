import {test,expect} from "vitest";
import {createSqliteDatabase} from "../helpers/sqlite";
import {savePublications} from "../../app/api/contents/batch/route";
import {createAccountsResponse} from "../../app/api/accounts/route";
test("quick entry is atomic, retries cannot duplicate a batch and account profiles survive edits",async()=>{
 const {database,dispose}=createSqliteDatabase();
 try{
 const post=(body:unknown)=>new Request("http://localhost/",{method:"POST",body:JSON.stringify(body)});
 const ids=[];
 for(const platform of ["douyin","kuaishou"]){
 const response=await createAccountsResponse(post({platform,name:"同名",cadence:"每周两更",currentFollowers:"9"}),database,"test");
 const {data}=await response.json() as {data:{id:string;currentFollowers:number}};
 expect(data.currentFollowers).toBe(9);
 ids.push(data.id);
 }
 const rows=ids.map(accountId=>({title:"新作品",accountId,stage:"published",publishedAt:"2026-10-01T00:00:00+08:00"}));
 const batchId=crypto.randomUUID();
 const count=()=>database.prepare("select count(*) n from contents").first();
 expect((await savePublications(post({batchId,rows:[rows[0],{...rows[1],accountId:"missing"}]}),database)).status).toBe(400);
 expect(await count()).toEqual({n:0});
 expect((await savePublications(post({batchId,rows}),database)).status).toBe(201);
 expect((await savePublications(post({batchId,rows}),database)).status).toBe(400);
 expect(await count()).toEqual({n:2});
 }finally{dispose();}
});
