// Read-only inspection of the personal database; all proposed writes run in memory.
import { readFileSync } from "node:fs";
import { readImportFile } from "../lib/imports/file";
import { planReconciliation } from "../lib/imports/reconcile";
import { dumpLocalDatabase } from "../lib/runtime/local-sqlite";
import { createSqliteDatabase } from "../tests/helpers/sqlite";

const [file, state] = process.argv.slice(2);
if (!file || !state) throw new Error("Usage: check-feishu-reconciliation.ts <xlsx> <d1-state>");
const rows = await readImportFile(new File([readFileSync(file)], "source.xlsx"));
const { database, dispose } = createSqliteDatabase(await dumpLocalDatabase(state));
try {
  const plan = await planReconciliation(database, rows, "source.xlsx");
  console.log("PLAN", JSON.stringify(plan.receipt));
  if (plan.receipt.conflicts.length) throw new Error("存在对账冲突，隔离库未执行。");
  await database.batch(plan.statements);
  const after = await database.prepare("SELECT (SELECT COUNT(*) FROM contents WHERE deleted_at IS NULL) contents,(SELECT COUNT(*) FROM finance_entries WHERE deleted_at IS NULL) finance,(SELECT SUM(amount_minor) FROM finance_entries WHERE deleted_at IS NULL) income,(SELECT SUM(settled_amount_minor) FROM finance_entries WHERE deleted_at IS NULL) settled,(SELECT COUNT(*) FROM reviews) reviews,(SELECT COUNT(*) FROM finance_entries WHERE content_id IS NOT NULL AND deleted_at IS NULL) linked").first();
  console.log("AFTER", JSON.stringify(after));
  const repeat = await planReconciliation(database, [...rows].reverse(), "source.xlsx");
  console.log("REORDERED", JSON.stringify(repeat.receipt));
  if (repeat.receipt.newContents || repeat.receipt.newFinance || repeat.receipt.newReviews || repeat.receipt.conflicts.length) throw new Error("重排再次导入未通过幂等检查。");
} finally { dispose(); }
