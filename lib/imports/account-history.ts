import type {DatabaseClient} from "../repositories/database";
import {sha256Hex} from "../backup/manifest";

type Name={platform:string;name:string};
export async function accountHistory(db:DatabaseClient){
  const enabled=await db.prepare("SELECT 1 FROM sqlite_master WHERE name='account_aliases'").first();
  const aliases=enabled?(await db.prepare("SELECT h.platform,h.name,a.platform AS currentPlatform,a.name AS currentName FROM account_aliases h JOIN accounts a ON a.id=h.account_id WHERE a.deleted_at IS NULL").all<Name & {currentPlatform:string;currentName:string}>()).results:[];
  return (platform:unknown,name:unknown)=>{
    const alias=aliases.find(a=>a.platform===platform && a.name===name);
    const current={platform:String(alias?.currentPlatform??platform),name:String(alias?.currentName??name)};
    return [current,...aliases.filter(a=>a.currentPlatform===current.platform && a.currentName===current.name).map(({platform,name})=>({platform,name}))];
  };
}

// Existing import keys include the platform and display name. Check every historical
// spelling before assigning a new key, including rows without an external number.
export async function importIdentities(row:Record<string,unknown>, names:Name[], ordinal:number, hash:(row:Record<string,unknown>)=>Promise<string>){
  return Promise.all(names.map(async ({platform,name})=>{
    const normalized="accountName" in row ? {...row,platform,accountName:name,accountId:platform+":"+name} : {...row,platform,name};
    const fingerprint=await hash(normalized);
    const rowKey=await sha256Hex(JSON.stringify([platform,name,row.sourceRowId?["id",row.sourceRowId]:["row",fingerprint,ordinal]]));
    return {fingerprint,rowKey};
  }));
}
