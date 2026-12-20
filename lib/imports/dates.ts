import { DomainValidationError } from "../domain/errors";

const DAY_MS = 86_400_000;

export function normalizeImportDate(value: string, date1904 = false): string | null {
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= (date1904 ? 0 : 1) && serial < 2_958_466 && (date1904 || Math.floor(serial) !== 60)) {
      const epoch = date1904 ? Date.UTC(1904, 0, 1) : serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
      // Excel stores wall-clock dates, not UTC instants. These imports use China time.
      return new Date(epoch + Math.round(serial * DAY_MS)).toISOString().replace(/Z$/, "+08:00");
    }
  }
  const match = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (!match) return text;
  const [, year, month, day, hour = "00", minute = "00", second = "00", fraction = "", rawZone = "+08:00"] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month) || date.getUTCDate() !== Number(day) || date.getUTCHours() !== Number(hour) || date.getUTCMinutes() !== Number(minute) || date.getUTCSeconds() !== Number(second)) {
    throw new DomainValidationError("IMPORT_DATE_INVALID", "日期无效，请检查年月日和时间是否正确。", "date");
  }
  const zone = /^[+-]\d{4}$/.test(rawZone) ? `${rawZone.slice(0, 3)}:${rawZone.slice(3)}` : rawZone;
  if (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59)) throw new DomainValidationError("IMPORT_DATE_INVALID", "日期时区无效。", "date");
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute}:${second}${fraction}${zone}`;
}

export const IMPORT_DATE_HEADERS = new Set([
  "发布时间", "实际发布时间", "发布日期", "计划发布时间", "计划时间", "发生日期", "收入日期", "日期", "结算日期",
  "date", "planned_at", "published_at", "publish_date", "occurred_at", "settled_at", "expected_settlement_at",
]);
