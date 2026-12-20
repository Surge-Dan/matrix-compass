import type { ContentStage } from "../domain/content";
import type { DatabaseClient } from "./database";

export interface ContentRecord {
  id: string;
  accountId: string;
  title: string;
  contentType: string | null;
  stage: ContentStage;
  plannedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  importBatchId?: string | null;
}

export function createContentRepository(database: DatabaseClient) {
  return {
    async insert(content: ContentRecord) {
      await database
        .prepare(
          "INSERT INTO contents (id, title, account_id, content_type, stage, planned_at, published_at, source, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 1, ?, ?)",
        )
        .bind(
          content.id,
          content.title,
          content.accountId,
          content.contentType,
          content.stage,
          content.plannedAt,
          content.publishedAt,
          content.createdAt,
          content.updatedAt,
        )
        .run();
      if (content.importBatchId) {
        await database.prepare("UPDATE contents SET import_batch_id = ? WHERE id = ?").bind(content.importBatchId, content.id).run();
      }
      return content;
    },

    async count() {
      const row = await database
        .prepare("SELECT COUNT(*) AS count FROM contents WHERE deleted_at IS NULL")
        .first<{ count: number }>();
      if (!row) {
        throw new Error("Content count is unavailable");
      }
      return row.count;
    },

    async findById(id: string) {
      return database
        .prepare(
          "SELECT id, external_id AS serial, tags, url, account_id AS accountId, title, content_type AS contentType, stage, planned_at AS plannedAt, published_at AS publishedAt, created_at AS createdAt, updated_at AS updatedAt FROM contents WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(id)
        .first<ContentRecord>();
    },

    async list(filters: { stage?: ContentStage } = {}) {
      const params: unknown[] = [];
      const condition = filters.stage ? "AND stage = ?" : "";
      if (filters.stage) params.push(filters.stage);
      const result = await database.prepare(`SELECT id, external_id AS serial, tags, url, account_id AS accountId, title, content_type AS contentType, stage, planned_at AS plannedAt, published_at AS publishedAt, created_at AS createdAt, updated_at AS updatedAt FROM contents WHERE deleted_at IS NULL ${condition} ORDER BY COALESCE(published_at, planned_at) DESC, created_at DESC, rowid DESC`).bind(...params).all<ContentRecord>();
      return result.results;
    },

    async remove(id: string, updatedAt: string) {
      const tables = await database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('finance_entries','reviews','content_snapshots')").all<{ name: string }>();
      const guard = tables.results.map(({ name }) => `NOT EXISTS (SELECT 1 FROM ${name} WHERE content_id=contents.id${name === "finance_entries" ? " AND deleted_at IS NULL" : ""})`).join(" AND ") || "1";
      await database.prepare(`UPDATE contents SET deleted_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND ${guard}`).bind(updatedAt, updatedAt, id).run();
      if (await this.findById(id)) throw new Error("作品仍有关联收入、复盘或表现数据，请先处理引用。");
    },

    async update(id: string, input: { title: string; stage: ContentStage; plannedAt: string | null; publishedAt: string | null; accountId?: string; contentType?: string | null }, updatedAt: string) {
      const existing = await this.findById(id);
      if (!existing) return null;
      const accountId = input.accountId ?? existing.accountId;
      // Early schemas have no finance/review tables; preserve the core repository
      // contract while retaining atomic reference guards when those modules exist.
      const tables = await database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('finance_entries','reviews')").all<{ name: string }>();
      const guards = tables.results.map(({ name }) => name === "finance_entries"
        ? "NOT EXISTS (SELECT 1 FROM finance_entries WHERE content_id=contents.id AND deleted_at IS NULL AND account_id<>?)"
        : "NOT EXISTS (SELECT 1 FROM reviews WHERE content_id=contents.id AND account_id IS NOT NULL AND account_id<>?)");
      await database.prepare(`UPDATE contents SET title = ?, account_id = ?, content_type = ?, stage = ?, planned_at = ?, published_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM accounts WHERE id=? AND deleted_at IS NULL)${guards.length ? ` AND ${guards.join(" AND ")}` : ""}`).bind(input.title, accountId, input.contentType === undefined ? existing.contentType : input.contentType, input.stage, input.plannedAt, input.publishedAt, updatedAt, id, accountId, ...guards.map(() => accountId)).run();
      const after = await this.findById(id);
      if (after && (after.accountId !== (input.accountId ?? existing.accountId) || after.updatedAt !== updatedAt)) throw new Error("作品关联已变化，请检查关联账号和财务或复盘记录后重试。");
      return after;
    },
  };
}
