import {accountHistory,importIdentities} from "./account-history";
import type { DatabaseClient, DatabaseStatement } from "../repositories/database";
import { mapImportRows } from "./parser";
import { rowFingerprint } from "./service";
import { sha256Hex } from "../backup/manifest";
import { UNASSIGNED_ACCOUNT_NAME } from "./attribution";

type Row = Record<string, string>;
type Stored = Record<string, string | number | null>;
const stateTables = ["accounts", "contents", "finance_entries", "reviews", "imported_row_keys", "import_batches"] as const;
const text = (row: Row, ...fields: string[]) => fields.map((key) => row[key]?.trim()).find(Boolean) || "";
const sameDate = (a: unknown, b: unknown) => (!a && !b) || (typeof a === "string" && typeof b === "string" && Date.parse(a) === Date.parse(b));
const sourceId = (row: Row) => text(row, "external_id", "发布序号", "作品链接");

/** Read-only plan; the caller backs up, checks conflicts, then executes one atomic batch. */
export async function planReconciliation(database: DatabaseClient, rows: Row[], fileName: string) {
  if (!rows.length || rows.length > 1000) throw new Error("整表补齐支持1至1000行，请分批导入。");
  const timestamp = new Date().toISOString(); const batchId = crypto.randomUUID();
  const atomic = database as DatabaseClient & { batch?: (statements: DatabaseStatement[]) => Promise<{ results: Stored[] }[]> };
  if (!atomic.batch) throw new Error("数据库不支持一致性对账，请重启本地服务。");
  const state = await atomic.batch(stateTables.map((table) => database.prepare(`SELECT * FROM ${table} ORDER BY id`)));
  const snapshot = Object.fromEntries(stateTables.map((table, index) => [table, state[index].results])) as Record<typeof stateTables[number], Stored[]>;
  const token = await sha256Hex(JSON.stringify({ rows, state: state.map((part) => part.results) }));
  const accountRows = { results: snapshot.accounts.filter((r) => r.deleted_at === null) };
  const contentRows = { results: snapshot.contents.filter((r) => r.deleted_at === null) };
  const financeRows = { results: snapshot.finance_entries.filter((r) => r.deleted_at === null) };
  const reviewRows = { results: [...snapshot.reviews] }; const keyRows = { results: snapshot.imported_row_keys };
  const batchRows = { results: snapshot.import_batches.filter((r) => r.source === "file" && r.status === "committed") };
  const statements: DatabaseStatement[] = [];
  const receipt = { batchId, sourceRows: rows.length, sourceContents: 0, newContents: 0, matchedContents: 0, newFinance: 0, matchedFinance: 0, linkedFinance: 0, newReviews: 0, externalContents: 0, skipped: 0, sourceIncomeMinor: 0, acceptedIncomeMinor: 0, sourceSettledMinor: 0, pending: [] as { sourceId: string; message: string }[], conflicts: [] as { sourceId: string; message: string }[] };
  const keys = new Map(keyRows.results.map((row) => [`${row.target}:${row.row_key}`, row]));
  const importedBatches = new Set(batchRows.results.map((b) => b.id));
  const imported = (row: Stored) => row.source === "file" || importedBatches.has(row.import_batch_id);
  const usedContents = new Set<string>(); const usedFinance = new Set<string>(); const seenSource = new Set<string>();
  const issue = (row: Row, message: string) => ({ sourceId: sourceId(row), message });
  const history=await accountHistory(database);
  async function identity(target: string, mapped: Record<string, unknown>) {
    const variants=await importIdentities(mapped,history(mapped.platform,mapped.accountName),1,rowFingerprint);
    const matched=variants.find(v=>keys.has(target+":"+v.rowKey)) ?? variants[0];
    return {...matched,previous:keys.get(target+":"+matched.rowKey)};
  }
  function register(target: string, id: string, key: { rowKey: string; fingerprint: string; previous?: Stored }) {
    if (key.previous) return;
    statements.push(database.prepare("INSERT INTO imported_row_keys(id,target,row_key,fingerprint,record_id,batch_id,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(), target, key.rowKey, key.fingerprint, id, batchId, timestamp));
    keys.set(`${target}:${key.rowKey}`, { record_id: id, fingerprint: key.fingerprint });
  }
  for (const raw of rows) {
    const title = text(raw, "内容主题", "标题", "title", "content_title");
    if (!title) {
      if (Object.entries(raw).some(([k, v]) => !["发布序号", "序号", "发布编号"].includes(k) && v.trim())) receipt.conflicts.push(issue(raw, "整表补齐需要作品标题；独立收入请使用收入管理导入。"));
      else receipt.skipped++;
      continue;
    }
    receipt.sourceContents++;
    const mappedContent = mapImportRows([raw], "contents");
    const row = mappedContent.valid[0];
    if (!row) { receipt.conflicts.push(issue(raw, mappedContent.errors[0]?.message || "作品无法解析")); continue; }
    const canonical=history(row.platform,row.accountName)[0];
    const scope = JSON.stringify([canonical.platform, canonical.name, sourceId(raw) || title]);
    if (seenSource.has(scope)) { receipt.conflicts.push(issue(raw, "原表业务编号重复，请先确认是否同一作品。")); continue; }
    seenSource.add(scope);
    if (row.accountName === UNASSIGNED_ACCOUNT_NAME) receipt.externalContents++;
    const key = await identity("contents", row);
    if (key.previous && key.previous.fingerprint !== key.fingerprint) { receipt.conflicts.push(issue(raw, "作品源编号已存在但字段不同，未覆盖已有编辑。")); continue; }
    let account = accountRows.results.find((item) => item.platform === canonical.platform && item.name === canonical.name);
    if (!account) {
      account = { id: crypto.randomUUID(), platform: String(row.platform), name: String(row.accountName) };
      accountRows.results.push(account);
      statements.push(database.prepare("INSERT INTO accounts(id,platform,name,positioning,active,created_at,updated_at,import_batch_id) VALUES(?,?,?,?,1,?,?,?)").bind(account.id, account.platform, account.name, row.accountName === UNASSIGNED_ACCOUNT_NAME ? "记账容器；非自有账号，未接通平台" : null, timestamp, timestamp, batchId));
    }
    const candidates = key.previous ? contentRows.results.filter((item) => item.id === key.previous!.record_id) : contentRows.results.filter((item) => item.account_id === account!.id && item.title === row.title && item.content_type === row.contentType && item.stage === row.stage && sameDate(item.published_at, row.publishedAt) && sameDate(item.planned_at, row.plannedAt) && !usedContents.has(String(item.id))).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    // Indistinguishable legacy duplicates may be paired by occurrence only when no
    // financial/review association can be reassigned to a different copy.
    const duplicateHasLinks = candidates.length > 1 && candidates.some((c) => financeRows.results.some((f) => f.content_id === c.id) || reviewRows.results.some((v) => v.content_id === c.id));
    if (duplicateHasLinks || key.previous && !candidates.length) { receipt.conflicts.push(issue(raw, "作品匹配有歧义或原作品已删除，未新增。")); continue; }
    let content = candidates[0];
    if (content && !key.previous && !imported(content)) { receipt.conflicts.push(issue(raw, "同名同日存在手工作品，请确认归属后再补齐。")); continue; }
    if (!content) {
      content = { id: crypto.randomUUID(), account_id: account.id, title: String(row.title), published_at: row.publishedAt as string | null, planned_at: row.plannedAt as string | null, source: "file" };
      contentRows.results.push(content);
      statements.push(database.prepare("INSERT INTO contents(id,external_id,title,account_id,content_type,stage,planned_at,published_at,source,created_at,updated_at,import_batch_id) VALUES(?,?,?,?,?,?,?,?,'file',?,?,?)").bind(content.id, row.sourceRowId || null, row.title, account.id, row.contentType, row.stage, row.plannedAt, row.publishedAt, timestamp, timestamp, batchId));
      receipt.newContents++;
    } else receipt.matchedContents++;
    usedContents.add(String(content.id)); register("contents", String(content.id), key);
    const evidence = text(raw, "复盘"); const highlight = text(raw, "复盘亮点"); const problem = text(raw, "复盘问题"); const nextAction = text(raw, "优化方向");
    if (evidence || highlight || problem || nextAction) {
      const id = `import-review-${content.id}`;
      if (!reviewRows.results.some((item) => item.id === id || item.content_id === content.id && item.evidence === evidence)) {
        statements.push(database.prepare("INSERT INTO reviews(id,content_id,account_id,title,highlight,problem,next_action,evidence,status,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'open','file',?,?)").bind(id, content.id, account.id, `${row.title} · 原表复盘`, highlight || null, problem || null, nextAction || null, evidence || null, timestamp, timestamp));
        reviewRows.results.push({ id, content_id: content.id }); receipt.newReviews++;
      }
    }
    const mappedFinance = mapImportRows([raw], "finance"); const entry = mappedFinance.valid[0];
    // Source totals use the same strict cents parser; missing amounts remain unknown.
    if (entry && entry.direction === "income" && entry.currency === "CNY") { receipt.sourceIncomeMinor += Number(entry.amountMinor); receipt.sourceSettledMinor += Number(entry.settledAmountMinor); }
    if (!entry) { if (mappedFinance.errors.length) receipt.pending.push(issue(raw, mappedFinance.errors[0].message)); continue; }
    const financeKey = await identity("finance", entry);
    if (financeKey.previous && financeKey.previous.fingerprint !== financeKey.fingerprint) { receipt.conflicts.push(issue(raw, "收入源编号已存在但字段不同，未覆盖已有金额。")); continue; }
    const matches = financeKey.previous ? financeRows.results.filter((item) => item.id === financeKey.previous!.record_id) : financeRows.results.filter((item) => imported(item) && item.account_id === account!.id && item.direction === entry.direction && item.category === entry.category && item.amount_minor === entry.amountMinor && item.currency === entry.currency && item.settlement_status === entry.settlementStatus && item.settled_amount_minor === entry.settledAmountMinor && item.note === entry.note && sameDate(item.occurred_at, entry.occurredAt) && !usedFinance.has(String(item.id)));
    if (matches.length > 1 || financeKey.previous && !matches.length) { receipt.conflicts.push(issue(raw, "收入匹配有歧义或原收入已删除，未新增。")); continue; }
    let finance = matches[0];
    if (finance && finance.content_id && finance.content_id !== content.id) { receipt.conflicts.push(issue(raw, "已有收入关联另一作品，未覆盖。")); continue; }
    if (finance && (finance.account_id !== account.id || finance.amount_minor !== entry.amountMinor || finance.settled_amount_minor !== entry.settledAmountMinor || finance.currency !== entry.currency || finance.direction !== entry.direction)) { receipt.conflicts.push(issue(raw, "已有收入已修改，保留修改并等待人工核对。")); continue; }
    if (!finance) {
      finance = { id: crypto.randomUUID(), content_id: content.id };
      financeRows.results.push(finance);
      statements.push(database.prepare("INSERT INTO finance_entries(id,account_id,content_id,direction,category,amount_minor,currency,occurred_at,settlement_status,settled_amount_minor,note,source,created_at,updated_at,import_batch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,'file',?,?,?)").bind(finance.id, account.id, content.id, entry.direction, entry.category, entry.amountMinor, entry.currency, entry.occurredAt, entry.settlementStatus, entry.settledAmountMinor, entry.note, timestamp, timestamp, batchId));
      receipt.newFinance++;
    } else {
      receipt.matchedFinance++;
      if (!finance.content_id) { statements.push(database.prepare("UPDATE finance_entries SET content_id=?,version=version+1,updated_at=? WHERE id=? AND content_id IS NULL AND deleted_at IS NULL").bind(content.id, timestamp, finance.id)); receipt.linkedFinance++; }
    }
    usedFinance.add(String(finance.id)); register("finance", String(finance.id), financeKey);
    if (entry.direction === "income" && entry.currency === "CNY") receipt.acceptedIncomeMinor += Number(entry.amountMinor);
  }
  // Legacy imports had no durable source-row identity. Unmatched historical rows
  // may have been edited/deleted (including renamed owners). Do not limit this
  // check to the newly matched accounts: a renamed owner would escape it.
  for (const [table, target, used] of [["contents", "contents", usedContents], ["finance_entries", "finance", usedFinance]] as const) {
    const tracked = new Set(snapshot.imported_row_keys.filter((k) => k.target === target).map((k) => k.record_id));
    for (const old of snapshot[table]) if (imported(old) && !used.has(String(old.id)) && !tracked.has(old.id)) receipt.conflicts.push({ sourceId: String(old.external_id || "待核对"), message: "存在未匹配的旧导入记录，可能已修改账号、编辑或删除；请使用完整原表核对，未新增重复记录。" });
  }
  // CHECK(import_batches.success_rows >= 0) serves as an atomic assertion.
  // Validate every original row and table count in the same write transaction,
  // BEFORE any business write; concurrent changes roll back the entire batch.
  const guards: DatabaseStatement[] = [];
  for (const table of stateTables) {
    guards.push(database.prepare(`UPDATE import_batches SET success_rows=CASE WHEN (SELECT COUNT(*) FROM ${table}${table === "import_batches" ? " WHERE id<>?" : ""})=? THEN success_rows ELSE -1 END WHERE id=?`).bind(...(table === "import_batches" ? [batchId] : []), snapshot[table].length, batchId));
    for (const old of snapshot[table]) {
      const columns = Object.keys(old); // DB-owned schema, never user-provided identifiers.
      guards.push(database.prepare(`UPDATE import_batches SET success_rows=CASE WHEN EXISTS(SELECT 1 FROM ${table} WHERE ${columns.map((c) => `"${c.replaceAll('"', '""')}" IS ?`).join(" AND ")}) THEN success_rows ELSE -1 END WHERE id=?`).bind(...columns.map((c) => old[c]), batchId));
    }
  }
  statements.unshift(...guards);
  // Keep original rows (including unknown amounts and notes) inspectable in the portable batch record.
  statements.unshift(database.prepare("INSERT INTO import_batches(id,source,target,file_name,status,total_rows,success_rows,failed_rows,error_summary,created_at,completed_at) VALUES(?,'file','workspace',?,'committed',?,?,?,?,?,?)").bind(batchId, fileName, rows.length, receipt.newContents + receipt.newFinance, receipt.pending.length, JSON.stringify({ receipt, rawRows: rows }), timestamp, timestamp));
  return { receipt, token, statements: receipt.conflicts.length ? [] : statements };
}
