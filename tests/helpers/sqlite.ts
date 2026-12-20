import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import type { DatabaseClient, DatabaseStatement } from "../../lib/repositories/database";

export function createSqliteDatabase(snapshotSql?: string) {
  const sqlite = new DatabaseSync(":memory:");
  const directory = new URL("../../db/migrations/", import.meta.url);
  if (snapshotSql) sqlite.exec(snapshotSql);
  else for (const name of readdirSync(directory).filter((name) => /^\d+_.+\.sql$/.test(name)).sort()) sqlite.exec(readFileSync(new URL(name, directory), "utf8"));
  const database: DatabaseClient & { batch(statements: DatabaseStatement[]): Promise<unknown[]> } = {
    prepare(query: string) {
      let values: SQLInputValue[] = [];
      const statement: DatabaseStatement = {
        bind(...input) { values = input as SQLInputValue[]; return statement; },
        async first<T>() { return (sqlite.prepare(query).get(...values) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...values) as T[] }; },
        async run() { return /^\s*(SELECT|PRAGMA)\b/i.test(query) ? { results: sqlite.prepare(query).all(...values) } : sqlite.prepare(query).run(...values); },
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try { const results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  return { database, dispose: () => sqlite.close() };
}
