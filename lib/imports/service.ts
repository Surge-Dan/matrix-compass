import {accountHistory,importIdentities} from "./account-history";
import { validateAccountInput } from "../domain/account";
import { validateContentInput } from "../domain/content";
import { validateFinanceInput } from "../domain/finance";
import { createAccountRepository } from "../repositories/accounts";
import type { DatabaseClient, DatabaseStatement } from "../repositories/database";
import { mapImportRows, parseCsvRows, type ImportTarget } from "./parser";
import { sha256Hex } from "../backup/manifest";

export function previewImport(text: string, target: ImportTarget) {
  const rows = parseCsvRows(text);
  const mapped = mapImportRows(rows, target);
  return { target, totalRows: rows.length, ...mapped };
}

export async function rowFingerprint(row: Record<string, unknown>) {
  const canonical = Object.fromEntries(Object.keys(row).filter((key) => key !== "sourceRowId").sort().map((key) => [key, typeof row[key] === "string" ? row[key].normalize("NFC").trim() : row[key]]));
  return sha256Hex(JSON.stringify(canonical));
}

async function untrackedRecords(database: DatabaseClient, target: ImportTarget) {
  const table = target === "finance" ? "finance_entries" : target;
  const fields = target === "accounts" ? "a.platform,a.name,CASE WHEN a.active=1 THEN 'active' ELSE 'paused' END AS status" : target === "contents"
    ? "a.platform,a.name AS accountName,a.platform||':'||a.name AS accountId,r.title,r.content_type AS contentType,r.stage,r.planned_at AS plannedAt,r.published_at AS publishedAt"
    : "a.platform,a.name AS accountName,a.platform||':'||a.name AS accountId,r.content_id AS contentId,r.direction,r.category,r.amount_minor AS amountMinor,r.currency,r.occurred_at AS occurredAt,r.settlement_status AS settlementStatus,r.settled_amount_minor AS settledAmountMinor,r.expected_settlement_at AS expectedSettlementAt,r.settled_at AS settledAt,r.counterparty,r.note";
  const rows = await database.prepare(`SELECT r.id,r.import_batch_id AS originalBatch,${fields} FROM ${table} r ${target === "accounts" ? "JOIN accounts a ON a.id=r.id" : "JOIN accounts a ON a.id=r.account_id"} WHERE r.deleted_at IS NULL AND a.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM imported_row_keys k WHERE k.target=? AND k.record_id=r.id) ORDER BY r.id`).bind(target).all<Record<string, unknown>>();
  const candidates = new Map<string, { id: string; batchId: string | null }[]>();
  for (const { id, originalBatch, ...row } of rows.results) {
    const fingerprint = await rowFingerprint(row);
    const entries = candidates.get(fingerprint) ?? [];
    entries.push({ id: String(id), batchId: originalBatch ? String(originalBatch) : null });
    candidates.set(fingerprint, entries);
  }
  return candidates;
}

export async function commitImport(database: DatabaseClient, preview: ReturnType<typeof previewImport>, source = "csv", fileName: string | null = null, inputHash?: string) {
  const timestamp = new Date().toISOString();
  const batchId = crypto.randomUUID();
  if (!preview.valid.length) throw new Error("没有可写入的有效行。");
  if (preview.valid.length > 1000) throw new Error("单批最多导入1000条有效记录，请分批导入。");
  const atomic = database as DatabaseClient & { batch?: (statements: DatabaseStatement[]) => Promise<unknown> };
  if (!atomic.batch) throw new Error("数据库不支持原子导入，请重启本地服务。");
  if (inputHash && await database.prepare("SELECT id FROM import_batches WHERE target=? AND input_hash=? AND status IN ('preview','committed')").bind(preview.target, inputHash).first()) throw new Error("这份数据已导入或正在导入，请查看历史批次；如需重导，请先回滚原批次。");
  // Hash-enabled production imports use the schema6 ledger. Legacy no-hash
  // callers can still use older isolated schemas without this table.
  const identities = new Map<string, string>();
  if (inputHash) {
    const stored = await database.prepare("SELECT row_key,fingerprint FROM imported_row_keys WHERE target=?").bind(preview.target).all<{ row_key: string; fingerprint: string }>();
    for (const row of stored.results) identities.set(row.row_key, row.fingerprint);
  }
  const occurrences = new Map<string, number>();
  const historical = inputHash ? await untrackedRecords(database, preview.target) : new Map<string, { id: string; batchId: string | null }[]>();
  const adopted: { rowKey: string; fingerprint: string; id: string; batchId: string | null }[] = [];
  const pending: { row: Record<string, unknown>; rowKey: string; fingerprint: string }[] = [];
  let duplicateRows = 0; let conflictRows = 0;
  const history=await accountHistory(database);
  for (const original of preview.valid) {
    const names=history(original.platform,preview.target==="accounts"?original.name:original.accountName);
    const {platform,name}=names[0];
    const row=preview.target==="accounts"?{...original,platform,name}:{...original,platform,accountName:name,accountId:platform+":"+name};
    const fingerprint = await rowFingerprint(row);
    const ordinal = (occurrences.get(fingerprint) ?? 0) + 1;
    occurrences.set(fingerprint, ordinal);
    const variants=await importIdentities(row,names,ordinal,rowFingerprint);
    const rowKey=variants[0].rowKey;
    const previous=inputHash?variants.find(v=>identities.has(v.rowKey)):undefined;
    if (previous) {
      if (identities.get(previous.rowKey) === previous.fingerprint) duplicateRows += 1;
      else conflictRows += 1;
      continue;
    }
    identities.set(rowKey, fingerprint);
    const match = historical.get(fingerprint)?.shift();
    if (match) {
      adopted.push({ rowKey, fingerprint, ...match });
      duplicateRows += 1;
      continue;
    }
    pending.push({ row, rowKey, fingerprint });
  }
  const statements: DatabaseStatement[] = [inputHash
    ? database.prepare("INSERT INTO import_batches(id,source,target,file_name,status,total_rows,success_rows,failed_rows,created_at,input_hash) VALUES(?,?,?,?,'committed',?,?,?,?,?)").bind(batchId, source, preview.target, fileName, preview.totalRows, pending.length, preview.errors.length, timestamp, inputHash)
    : database.prepare("INSERT INTO import_batches(id,source,target,file_name,status,total_rows,success_rows,failed_rows,created_at) VALUES(?,?,?,?,'committed',?,?,?,?)").bind(batchId, source, preview.target, fileName, preview.totalRows, preview.valid.length, preview.errors.length, timestamp)];
  const accountMap = new Map((await createAccountRepository(database).list()).map((account) => [JSON.stringify([account.platform, account.name]), account]));
  for (const entry of adopted) statements.push(database.prepare("INSERT INTO imported_row_keys(id,target,row_key,fingerprint,record_id,batch_id,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(), preview.target, entry.rowKey, entry.fingerprint, entry.id, entry.batchId ?? batchId, timestamp));
  for (const { row, rowKey, fingerprint } of pending) {
    const platform = String(row.platform);
    const name = String(preview.target === "accounts" ? row.name : row.accountName);
    const key = JSON.stringify([platform, name]);
    let account = accountMap.get(key);
    if (!account) {
      account = { id: crypto.randomUUID(), ...validateAccountInput({ platform, name }), createdAt: timestamp, updatedAt: timestamp };
      statements.push(database.prepare("INSERT INTO accounts(id,platform,name,active,version,created_at,updated_at,import_batch_id) VALUES(?,?,?,1,1,?,?,?)").bind(account.id, account.platform, account.name, timestamp, timestamp, batchId));
      accountMap.set(key, account);
    }
    const recordId = preview.target === "accounts" ? account.id : crypto.randomUUID();
    if (preview.target === "contents") {
      const content = validateContentInput({ accountId: account.id, title: String(row.title), contentType: typeof row.contentType === "string" ? row.contentType : null, stage: String(row.stage), plannedAt: typeof row.plannedAt === "string" ? row.plannedAt : null, publishedAt: typeof row.publishedAt === "string" ? row.publishedAt : null });
      statements.push(database.prepare("INSERT INTO contents(id,account_id,title,content_type,stage,planned_at,published_at,source,created_at,updated_at,import_batch_id) VALUES(?,?,?,?,?,?,?,'file',?,?,?)").bind(recordId, account.id, content.title, content.contentType, content.stage, content.plannedAt, content.publishedAt, timestamp, timestamp, batchId));
    } else if (preview.target === "finance") {
      const entry = validateFinanceInput({ ...row, accountId: account.id });
      statements.push(database.prepare("INSERT INTO finance_entries(id,account_id,content_id,direction,category,amount_minor,currency,occurred_at,settlement_status,settled_amount_minor,expected_settlement_at,settled_at,counterparty,note,source,created_at,updated_at,import_batch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'file',?,?,?)").bind(recordId, account.id, entry.contentId, entry.direction, entry.category, entry.amountMinor, entry.currency, entry.occurredAt, entry.settlementStatus, entry.settledAmountMinor, entry.expectedSettlementAt, entry.settledAt, entry.counterparty, entry.note, timestamp, timestamp, batchId));
    }
    if (inputHash) statements.push(database.prepare("INSERT INTO imported_row_keys(id,target,row_key,fingerprint,record_id,batch_id,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(), preview.target, rowKey, fingerprint, recordId, batchId, timestamp));
  }
  statements.push(database.prepare("UPDATE import_batches SET completed_at=?,duplicate_rows=?,conflict_rows=? WHERE id=?").bind(timestamp, duplicateRows, conflictRows, batchId));
  await atomic.batch(statements);
  return { batchId, status: "committed", totalRows: preview.totalRows, successRows: pending.length, duplicateRows, conflictRows, failedRows: preview.errors.length, skippedRows: preview.skipped.length };
}

export async function rollbackImport(database: DatabaseClient, batchId: string) {
  const kind = await database.prepare("SELECT target FROM import_batches WHERE id=?").bind(batchId).first<{ target: string }>();
  if (kind?.target === "workspace") throw new Error("整表补齐包含历史关联回填，不支持按批次撤销；请保留操作前备份并使用恢复预演核对。");
  const batch = await database
    .prepare("SELECT id, status FROM import_batches WHERE id = ?")
    .bind(batchId)
    .first<{ id: string; status: string }>();
  if (!batch) throw new Error("导入批次不存在。");
  if (batch.status !== "committed") throw new Error("只能回滚已成功写入的批次。");
  const timestamp = new Date().toISOString();
  const atomic = database as DatabaseClient & { batch?: (statements: DatabaseStatement[]) => Promise<unknown> };
  if (!atomic.batch) throw new Error("数据库不支持原子回滚，请重启本地服务。");
  const schema = await database.prepare("SELECT schema_version FROM matrix_compass_meta WHERE id=1").first<{ schema_version: number }>();
  await atomic.batch([
    database.prepare("UPDATE finance_entries SET deleted_at = ?, version = version + 1, updated_at = ? WHERE import_batch_id = ? AND deleted_at IS NULL").bind(timestamp, timestamp, batchId),
    database.prepare("UPDATE contents SET deleted_at = ?, version = version + 1, updated_at = ? WHERE import_batch_id = ? AND deleted_at IS NULL").bind(timestamp, timestamp, batchId),
    database.prepare("UPDATE accounts SET deleted_at = ?, active = 0, version = version + 1, updated_at = ? WHERE import_batch_id = ? AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM contents WHERE contents.account_id = accounts.id AND contents.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM finance_entries WHERE finance_entries.account_id = accounts.id AND finance_entries.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM reviews WHERE reviews.account_id = accounts.id)").bind(timestamp, timestamp, batchId),
    ...(schema && schema.schema_version >= 6 ? [database.prepare("DELETE FROM imported_row_keys WHERE (target='contents' AND record_id IN (SELECT id FROM contents WHERE import_batch_id=? AND deleted_at=?)) OR (target='finance' AND record_id IN (SELECT id FROM finance_entries WHERE import_batch_id=? AND deleted_at=?)) OR (target='accounts' AND record_id IN (SELECT id FROM accounts WHERE import_batch_id=? AND deleted_at=?))").bind(batchId, timestamp, batchId, timestamp, batchId, timestamp)] : []),
    database.prepare("UPDATE import_batches SET status = 'rolled-back', completed_at = ? WHERE id = ?").bind(timestamp, batchId),
  ]);
  return { batchId, status: "rolled-back" as const };
}
