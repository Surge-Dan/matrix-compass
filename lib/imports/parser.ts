import { validateContentInput } from "../domain/content";
import { validateAccountInput } from "../domain/account";
import { validateFinanceInput } from "../domain/finance";
import { DomainValidationError } from "../domain/errors";
import { normalizeImportDate } from "./dates";
import { UNASSIGNED_ACCOUNT_NAME } from "./attribution";

export type ImportTarget = "accounts" | "contents" | "finance";
export interface ImportError { row: number; message: string; field?: string; }
export interface ImportSkipped { row: number; message: string; }

function normalizeHeader(header: string) {
  return header.replace(/^\uFEFF/, "").trim();
}

export function parseCsvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const headers = (rows.shift() ?? []).map(normalizeHeader);
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

function pick(row: Record<string, string>, ...keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function mapStage(value: string, hasPublishedAt: boolean) {
  const stages = { "选题": "idea", "草稿": "idea", draft: "idea", idea: "idea", "创作中": "creating", creating: "creating", "待发布": "scheduled", "已排期": "scheduled", scheduled: "scheduled", "已发布": "published", published: "published", done: "published", "已复盘": "reviewed", reviewed: "reviewed", "已归档": "archived", archived: "archived" } as const;
  if (!value) return hasPublishedAt ? "published" : "scheduled";
  const stage = stages[value.toLowerCase() as keyof typeof stages];
  if (!stage) throw new DomainValidationError("IMPORT_STAGE_INVALID", `无法识别发布状态“${value}”。`, "发布状态");
  return stage;
}

const FINANCE_CATEGORIES: Record<string, string> = {
  "合作约稿": "brand-deal", "品牌合作": "brand-deal", "商业合作": "brand-deal", "brand-deal": "brand-deal",
  "流量主广告": "platform-share", "平台分成": "platform-share", "广告分成": "platform-share", "platform-share": "platform-share",
  "带货佣金": "affiliate", "带货": "affiliate", "联盟佣金": "affiliate", affiliate: "affiliate",
  "课程": "course", "课程收入": "course", course: "course", "设备成本": "equipment", equipment: "equipment", "其他": "other", other: "other",
};

function mapCategory(value: string) {
  if (!value) return "other";
  const categories = value.split(/[,，、;；\n]+/).map((item) => FINANCE_CATEGORIES[item.trim().toLowerCase()]);
  if (categories.some((item) => !item)) throw new DomainValidationError("IMPORT_CATEGORY_INVALID", `无法识别收入类型“${value}”。`, "收入类型");
  return categories.length > 1 ? "other" : categories[0];
}

function toMinor(value: string, field: string, required = true) {
  if (!value) {
    if (!required) return 0;
    throw new DomainValidationError("IMPORT_AMOUNT_REQUIRED", `${field}未填写，请补充后再导入；不会自动补成 0。`, field);
  }
  const normalized = value.replace(/[¥￥,，\s]/g, "").replace(/元$/, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new DomainValidationError("IMPORT_AMOUNT_INVALID", `${field}应为最多两位小数的金额。`, field);
  const [whole, fraction = ""] = normalized.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor)) throw new DomainValidationError("IMPORT_AMOUNT_INVALID", `${field}超出可处理的范围。`, field);
  return minor;
}

const SETTLEMENTS: Record<string, string> = { "已结算": "settled", "待结算": "pending", "未结算": "pending", "部分结算": "partial", "已取消": "cancelled", "逾期": "overdue", settled: "settled", pending: "pending", partial: "partial", cancelled: "cancelled", overdue: "overdue" };
const DIRECTIONS: Record<string, string> = { "收入": "income", income: "income", "支出": "expense", "成本": "expense", expense: "expense" };

function isPlaceholder(row: Record<string, string>) {
  return Object.entries(row).every(([key, value]) => ["发布序号", "序号", "发布编号"].includes(key) || !value.trim());
}

function hasFinanceData(row: Record<string, string>) {
  return Boolean(pick(row, "收入类型", "类型", "category", "收入金额", "金额", "amount", "结算状态", "settlement_status", "收支方向", "方向", "direction", "已结算金额", "settled_amount"));
}

export function mapImportRows(rows: Record<string, string>[], target: ImportTarget) {
  const valid: Record<string, unknown>[] = [];
  const errors: ImportError[] = [];
  const skipped: ImportSkipped[] = [];
  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    try {
      if (isPlaceholder(row)) { skipped.push({ row: rowNumber, message: "空白占位行（仅含序号）" }); return; }
      if (target === "finance" && !hasFinanceData(row)) { skipped.push({ row: rowNumber, message: "发布记录未填写收支信息" }); return; }
      const suppliedName = pick(row, "账号", "账号名称", "account", "account_name", "name");
      const account = validateAccountInput({ platform: pick(row, "平台", "platform", "Platform"), name: suppliedName || (target !== "accounts" && pick(row, "内容主题", "标题", "title", "content_title") ? UNASSIGNED_ACCOUNT_NAME : "") });
      const platform = account.platform;
      const accountName = account.name;
      const sourceRowId = pick(row, "external_id", "发布序号", "作品链接") || null;
      if (target === "accounts") {
        valid.push({ ...account, sourceRowId });
      } else if (target === "contents") {
        const title = pick(row, "内容主题", "标题", "title", "content_title");
        const actualDate = pick(row, "实际发布时间", "published_at", "发布时间");
        const plannedDate = pick(row, "计划发布时间", "计划时间", "planned_at");
        const genericDate = pick(row, "发布日期", "date", "publish_date");
        const stage = mapStage(pick(row, "发布状态", "stage", "status"), Boolean(actualDate));
        const publishedAt = stage === "published" || stage === "reviewed" ? normalizeImportDate(actualDate || genericDate || plannedDate) : null;
        const plannedAt = normalizeImportDate(plannedDate || (!publishedAt ? actualDate || genericDate : ""));
        const content = validateContentInput({ title, accountId: `${platform}:${accountName}`, contentType: pick(row, "发布类型", "内容类型", "content_type"), plannedAt, publishedAt, stage });
        valid.push({ ...content, platform, accountName, sourceRowId });
      } else {
        const originalCategory = pick(row, "收入类型", "类型", "category");
        const category = mapCategory(originalCategory);
        const amountMinor = toMinor(pick(row, "金额", "收入金额", "amount"), "收入金额");
        const directionText = pick(row, "收支方向", "方向", "direction") || "income";
        const direction = DIRECTIONS[directionText.toLowerCase()] ?? directionText;
        const settlementText = pick(row, "结算状态", "settlement_status") || "pending";
        const settlementStatus = SETTLEMENTS[settlementText.toLowerCase()] ?? settlementText;
        const settledText = pick(row, "已结算金额", "settled_amount");
        const settledAmountMinor = !settledText && settlementStatus === "settled" && direction === "income" ? amountMinor : toMinor(settledText, "已结算金额", false);
        const financeDate = pick(row, "发生日期", "收入日期", "日期", "occurred_at", "date");
        const publicationDate = pick(row, "发布时间", "发布日期", "published_at", "publish_date");
        const note = [pick(row, "备注", "note"), /[,，、;；\n]/.test(originalCategory) ? `原始收入类型：${originalCategory}` : "", !financeDate && publicationDate ? "发生日期沿用作品发布时间（原表未提供收入发生日期）" : ""].filter(Boolean).join("；") || null;
        const input = validateFinanceInput({
          accountId: `${platform}:${accountName}`,
          direction, category, amountMinor,
          currency: pick(row, "币种", "currency") || "CNY",
          occurredAt: normalizeImportDate(financeDate || publicationDate) ?? "",
          settlementStatus, settledAmountMinor, note,
        });
        valid.push({ ...input, platform, accountName, sourceRowId });
      }
    } catch (error) {
      errors.push({ row: rowNumber, message: error instanceof Error ? error.message : "数据无效", ...(error instanceof DomainValidationError ? { field: error.field } : {}) });
    }
  });
  return { valid, errors, skipped };
}
