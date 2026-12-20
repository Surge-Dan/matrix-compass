import type { AccountStatus } from "../domain/account";
import type { DatabaseClient } from "./database";

export interface AccountRecord {
  id: string;
  platform: string;
  name: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
  positioning?: string | null;
  cadence?: string | null;
  topicDirections?: string | null;
  monetizationPaths?: string | null;
  currentFollowers?: number | null;
  importBatchId?: string | null;
}

interface StoredAccountRow extends Pick<AccountRecord, "positioning" | "cadence" | "topicDirections" | "monetizationPaths" | "currentFollowers"> {
  id: string;
  platform: string;
  name: string;
  active: number | boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function toStatus(row: Pick<StoredAccountRow, "active" | "deletedAt">): AccountStatus {
  if (row.deletedAt) return "archived";
  return row.active ? "active" : "paused";
}

function toAccount(row: StoredAccountRow): AccountRecord {
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    positioning: row.positioning, cadence: row.cadence, topicDirections: row.topicDirections,
    monetizationPaths: row.monetizationPaths, currentFollowers: row.currentFollowers,
    status: toStatus(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createAccountRepository(database: DatabaseClient) {
  async function noReferences() {
    const tables = await database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contents','finance_entries','reviews')").all<{ name: string }>();
    return tables.results.map(({ name }) => `NOT EXISTS (SELECT 1 FROM ${name} WHERE account_id=accounts.id${name === "reviews" ? "" : " AND deleted_at IS NULL"})`).join(" AND ") || "1";
  }
  return {
    async insert(account: AccountRecord) {
      await database
        .prepare(
          "INSERT INTO accounts (id, platform, name, active, deleted_at, version, created_at, updated_at, positioning,cadence,topic_directions,monetization_paths,current_followers) VALUES (?, ?, ?, ?, ?, 1, ?, ?,?,?,?,?,?)",
        )
        .bind(
          account.id,
          account.platform,
          account.name,
          account.status === "active" ? 1 : 0,
          account.status === "archived" ? account.updatedAt : null,
          account.createdAt,
          account.updatedAt, account.positioning ?? null, account.cadence ?? null, account.topicDirections ?? null, account.monetizationPaths ?? null, account.currentFollowers ?? null,
        )
        .run();
      if (account.importBatchId) {
        await database.prepare("UPDATE accounts SET import_batch_id = ? WHERE id = ?").bind(account.importBatchId, account.id).run();
      }
      return account;
    },

    async count() {
      const row = await database
        .prepare("SELECT COUNT(*) AS count FROM accounts WHERE deleted_at IS NULL")
        .first<{ count: number }>();
      if (!row) {
        throw new Error("Account count is unavailable");
      }
      return row.count;
    },

    async findById(id: string) {
      const row = await database
        .prepare(
          "SELECT id, platform, name, positioning, cadence, topic_directions AS topicDirections, monetization_paths AS monetizationPaths, current_followers AS currentFollowers, active, deleted_at AS deletedAt, created_at AS createdAt, updated_at AS updatedAt FROM accounts WHERE id = ?",
        )
        .bind(id)
        .first<StoredAccountRow>();
      return row ? toAccount(row) : null;
    },

    async list() {
      const result = await database.prepare("SELECT id, platform, name, positioning, cadence, topic_directions AS topicDirections, monetization_paths AS monetizationPaths, current_followers AS currentFollowers, active, deleted_at AS deletedAt, created_at AS createdAt, updated_at AS updatedAt FROM accounts WHERE deleted_at IS NULL ORDER BY updated_at DESC").all<StoredAccountRow>();
      return result.results.map(toAccount);
    },

    async findByPlatformName(platform: string, name: string) {
      const row = await database.prepare("SELECT id, platform, name, positioning, cadence, topic_directions AS topicDirections, monetization_paths AS monetizationPaths, current_followers AS currentFollowers, active, deleted_at AS deletedAt, created_at AS createdAt, updated_at AS updatedAt FROM accounts WHERE platform = ? AND name = ? AND deleted_at IS NULL").bind(platform, name).first<StoredAccountRow>();
      return row ? toAccount(row) : null;
    },

    async remove(id: string, updatedAt: string) {
      await database.prepare(`UPDATE accounts SET deleted_at = ?, active = 0, version = version + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND ${await noReferences()}`).bind(updatedAt, updatedAt, id).run();
      const after = await this.findById(id);
      if (after && after.status !== "archived") throw new Error("账号仍有关联内容、财务或复盘记录，无法删除或归档。");
    },

    async update(id: string, input: Omit<AccountRecord,"id"|"createdAt"|"updatedAt">, updatedAt: string) {
      const existing = await this.findById(id);
      if (!existing || existing.status === "archived") return null;
      await database.prepare(`UPDATE accounts SET positioning=?,cadence=?,topic_directions=?,monetization_paths=?,current_followers=?,name = ?, platform = ?, active = ?, deleted_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND ((? <> 'archived' AND platform = ?) OR (${await noReferences()}))`).bind(input.positioning ?? null,input.cadence ?? null,input.topicDirections ?? null,input.monetizationPaths ?? null,input.currentFollowers ?? null,input.name, input.platform, input.status === "active" ? 1 : 0, input.status === "archived" ? updatedAt : null, updatedAt, id, input.status, input.platform).run();
      const after = await this.findById(id);
      if (after && (after.name !== input.name || after.platform !== input.platform || after.status !== input.status)) throw new Error("账号仍有关联内容、财务或复盘记录，无法删除、归档或修改平台，请刷新重试。");
      return after;
    },
    async hasReferences(id: string) {
      const content = await database.prepare("SELECT id FROM contents WHERE account_id = ? AND deleted_at IS NULL LIMIT 1").bind(id).first();
      if (content) return true;
      const financeTable = await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'finance_entries'").first();
      if (!financeTable) return false;
      return Boolean(await database.prepare("SELECT id FROM finance_entries WHERE account_id = ? AND deleted_at IS NULL LIMIT 1").bind(id).first());
    },
  };
}

/** Shared validation for live links; paused accounts remain legitimate record owners. */
export async function assertRecordLinks(database: DatabaseClient, accountId: string | null, contentId?: string | null) {
  if (accountId) {
    const account = await database.prepare("SELECT id FROM accounts WHERE id = ? AND deleted_at IS NULL").bind(accountId).first();
    if (!account) throw new Error("关联账号不存在或已归档，请重新选择。");
  }
  if (contentId) {
    const content = await database.prepare("SELECT account_id AS accountId FROM contents WHERE id = ? AND deleted_at IS NULL").bind(contentId).first<{ accountId: string }>();
    if (!content) throw new Error("关联作品不存在或已删除，请重新选择。");
    if (accountId && content.accountId !== accountId) throw new Error("关联作品不属于所选账号。");
    if (!accountId) await assertRecordLinks(database, content.accountId);
  }
}

export function validateRecordDate(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("日期格式无效，请重新填写。");
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const hour = Number(value.slice(11, 13)); const minute = Number(value.slice(14, 16)); const second = Number(value.slice(17, 19));
  if (hour > 23 || minute > 59 || second > 59) throw new Error("时间格式无效，请重新填写。");
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw new Error("日期不存在，请重新填写。");
  return new Date(value).toISOString();
}
