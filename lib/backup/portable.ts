import type { DatabaseClient, DatabaseStatement } from "../repositories/database";
import { sha256Hex } from "./manifest";

export const BACKUP_TABLES = ["import_batches", "accounts", "contents", "finance_entries", "reviews", "experiments", "content_snapshots", "imported_row_keys", "account_aliases"] as const;
type Row = Record<string, string | number | null>;
export interface PortableBackup { app: "matrix-compass"; formatVersion: 1; schemaVersion: number; createdAt: string; tables: Record<string, Row[]>; checksum: string }
async function checksum(backup: Omit<PortableBackup, "checksum">) { return sha256Hex(JSON.stringify(backup)); }

export async function createPortableBackup(database: DatabaseClient) {
  // D1 batch provides one consistent read transaction across all business tables.
  const batched = database as DatabaseClient & { batch?: (statements: DatabaseStatement[]) => Promise<{ results: Row[] }[]> };
  if (!batched.batch) throw new Error("数据库暂不支持一致性备份，请重启本地服务。");
  const tables = await database.prepare("SELECT 1 FROM sqlite_master WHERE name='account_aliases'").first() ? BACKUP_TABLES : BACKUP_TABLES.slice(0,-1);
  const results = await batched.batch(tables.map((table) => database.prepare(`SELECT * FROM ${table} ORDER BY id`)));
  const meta = await database.prepare("SELECT schema_version AS version FROM matrix_compass_meta WHERE id=1").first<{ version: number }>();
  const data: Omit<PortableBackup, "checksum"> = { app: "matrix-compass", formatVersion: 1, schemaVersion: meta?.version ?? 0, createdAt: new Date().toISOString(), tables: Object.fromEntries(tables.map((table, index) => [table, results[index].results])) };
  const backup: PortableBackup = { ...data, checksum: await checksum(data) };
  const id = crypto.randomUUID();
  await database.prepare("INSERT INTO backup_records(id,created_at,checksum,payload) VALUES(?,?,?,?)").bind(id, backup.createdAt, backup.checksum, JSON.stringify(backup)).run();
  return { id, backup };
}

export async function previewPortableBackup(database: DatabaseClient, value: unknown) {
  if (!value || typeof value !== "object" || JSON.stringify(value).length > 20 * 1024 * 1024) throw new Error("备份文件无效或超过20MB。");
  let backup = value as PortableBackup;
  const { checksum: actualChecksum, ...data } = backup;
  const expectedTables = BACKUP_TABLES.slice(0,backup.schemaVersion === 5 ? -2 : backup.schemaVersion === 6 ? -1 : undefined);
  if (backup.app !== "matrix-compass" || backup.formatVersion !== 1 || !backup.tables || Object.keys(backup.tables).length !== expectedTables.length || expectedTables.some((table) => !Object.hasOwn(backup.tables, table)) || ![5, 6, 7].includes(backup.schemaVersion) || actualChecksum !== await checksum(data)) throw new Error("备份格式、版本或校验值不匹配，未更改当前数据。");
  if (backup.schemaVersion === 5) backup = { ...backup, tables: { ...backup.tables, imported_row_keys: [] } };
  const hasAliases = await database.prepare("SELECT 1 FROM sqlite_master WHERE name='account_aliases'").first();
  if (!hasAliases && backup.schemaVersion===7) throw new Error("请升级工作台后再恢复。");
  if (backup.schemaVersion < 7) backup = { ...backup, tables: { ...backup.tables, account_aliases: [] } };
  const inserts: DatabaseStatement[] = [];
  let existingRows = 0; let conflicts = 0;
  const counts: Record<string, number> = {};
  const merged: Record<string, Map<string | number | null, Row>> = {};
  for (const table of BACKUP_TABLES) {
    if(table==="account_aliases" && !hasAliases) continue;
    const rows = backup.tables[table];
    if (!Array.isArray(rows) || rows.length > 20000) throw new Error("备份表结构无效或记录过多。");
    const schema = await database.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    const columns = schema.results.map((column) => column.name);
    const stored = await database.prepare(`SELECT * FROM ${table}`).all<Row>();
    const existing = new Map(stored.results.map((row) => [row.id, row]));
    merged[table] = new Map(existing);
    // Mirror partial/composite UNIQUE indexes over the merged data, including
    // collisions between two rows in the supplied file with distinct IDs.
    const uniqueKey = (row: Row): string | null => {
      if (table === "import_batches") return row.input_hash !== null && ["preview", "committed"].includes(String(row.status)) ? JSON.stringify([row.target, row.input_hash]) : null;
      if (table === "imported_row_keys") return JSON.stringify([row.target, row.row_key]);
      if (table === "accounts" || table === "account_aliases") return JSON.stringify([row.platform, row.name]);
      if (table === "contents" && row.external_id !== null) return JSON.stringify([row.account_id, row.external_id]);
      return null;
    };
    const unique = new Map(stored.results.flatMap((row) => { const key = uniqueKey(row); return key === null ? [] : [[key, row.id] as const]; }));
    const seen = new Set<string>();
    counts[table] = rows.length;
    for (const row of rows) {
      if (!row || typeof row !== "object" || typeof row.id !== "string" || seen.has(row.id) || Object.keys(row).length !== columns.length || columns.some((column) => !(column in row) || !(row[column] === null || typeof row[column] === "string" || (typeof row[column] === "number" && Number.isFinite(row[column]))))) throw new Error("备份记录的字段或编号无效。");
      seen.add(row.id);
      const key = uniqueKey(row);
      const collision = key !== null && unique.has(key) && unique.get(key) !== row.id;
      if (key !== null) unique.set(key, row.id);
      const previous = existing.get(row.id);
      if (!previous) merged[table].set(row.id, row);
      if (collision) conflicts += 1;
      else if (previous) {
        if (columns.every((column) => previous[column] === row[column])) existingRows += 1;
        else conflicts += 1;
      } else inserts.push(database.prepare(`INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(",")}) VALUES (${columns.map(() => "?").join(",")})`).bind(...columns.map((column) => row[column])));
    }
  }
  const names = new Set([...merged.accounts.values()].filter(a=>a.deleted_at===null).map(a=>JSON.stringify([a.platform,a.name])));
  for (const alias of merged.account_aliases?.values() ?? []) {
    if(!merged.accounts.has(alias.account_id) || names.has(JSON.stringify([alias.platform,alias.name]))) conflicts++;
  }
  // Tombstones remain portable, but live rows must pass the same relationship
  // rules as schema6 write guards (including owner consistency).
  const liveAccount = (id: Row[string]) => merged.accounts.get(id)?.deleted_at === null;
  const liveContent = (id: Row[string]) => {
    const row = merged.contents.get(id);
    return row && row.deleted_at === null && liveAccount(row.account_id) ? row : null;
  };
  for (const row of merged.contents.values()) if (row.deleted_at === null && !liveAccount(row.account_id)) throw new Error("备份有效作品关联了已删除或归档账号，无法恢复。");
  for (const table of ["finance_entries", "reviews", "content_snapshots"]) for (const row of merged[table].values()) {
    if (table === "finance_entries" && row.deleted_at !== null) continue;
    if ((table === "finance_entries" || table === "reviews" && row.account_id !== null) && !liveAccount(row.account_id)) throw new Error("备份有效记录关联了已删除或归档账号，无法恢复。");
    if (table === "content_snapshots" && row.content_id === null || table === "reviews" && row.account_id === null && row.content_id === null) throw new Error("备份记录缺少必要的账号或作品关联，无法恢复。");
    if (row.content_id !== null) {
      const content = liveContent(row.content_id);
      if (!content || table !== "content_snapshots" && row.account_id !== null && row.account_id !== content.account_id) throw new Error("备份有效记录的作品关联已删除或账号不一致，无法恢复。");
    }
  }
  for (const row of backup.tables.imported_row_keys) {
    if (!["accounts", "contents", "finance"].includes(String(row.target)) || typeof row.row_key !== "string" || typeof row.fingerprint !== "string") throw new Error("备份导入身份无效。");
    const table = row.target === "finance" ? "finance_entries" : String(row.target);
    const record = await database.prepare(`SELECT id FROM ${table} WHERE id=?`).bind(row.record_id).first();
    const batch = await database.prepare("SELECT id FROM import_batches WHERE id=?").bind(row.batch_id).first();
    if ((!record && !backup.tables[table].some((item) => item.id === row.record_id)) || (!batch && !backup.tables.import_batches.some((item) => item.id === row.batch_id))) throw new Error("备份导入身份缺少关联记录或批次。");
  }
  // Validate all references against the merged set before presenting a green preview.
  for (const [table, column, target] of [["contents", "account_id", "accounts"], ["finance_entries", "account_id", "accounts"], ["finance_entries", "content_id", "contents"], ["reviews", "account_id", "accounts"], ["reviews", "content_id", "contents"], ["content_snapshots", "content_id", "contents"]]) {
    const current = await database.prepare(`SELECT id FROM ${target}`).all<{ id: string }>();
    const ids = new Set([...current.results.map((row) => row.id), ...backup.tables[target].map((row) => row.id)]);
    if (backup.tables[table].some((row) => row[column] !== null && !ids.has(String(row[column])))) throw new Error("备份存在缺失的账号或作品关联，无法恢复。");
  }
  return { backup, inserts, counts, newRows: inserts.length, existingRows, conflicts, canRestore: conflicts === 0 };
}

export async function restorePortableBackup(database: DatabaseClient, backup: unknown) {
  const preview = await previewPortableBackup(database, backup);
  if (!preview.canRestore) throw new Error("备份与当前记录存在编号或导入身份冲突，未覆盖任何数据。请保留当前备份后在独立数据目录恢复。");
  const batched = database as DatabaseClient & { batch?: (statements: DatabaseStatement[]) => Promise<unknown> };
  if (!batched.batch) throw new Error("数据库不支持原子恢复，请重启服务。");
  await createPortableBackup(database);
  if (preview.inserts.length) await batched.batch(preview.inserts);
  return { restoredRows: preview.newRows, skippedRows: preview.existingRows };
}
