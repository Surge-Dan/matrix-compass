import { normalizeImportDate } from "../imports/dates";

export const METRIC_KEYS = ["views", "likes", "comments", "saves", "shares"] as const;
export type MetricKey = typeof METRIC_KEYS[number];
export type MetricSnapshot = { id: string; contentId: string; capturedAt: string; source?: string } & Record<MetricKey, number | null>;

export function validateMetricSnapshot(input: Record<string, unknown>) {
  const contentId = typeof input.contentId === "string" ? input.contentId.trim() : "";
  if (!contentId) throw new Error("请选择关联作品。");
  const capturedAt = normalizeImportDate(String(input.capturedAt ?? ""));
  if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) throw new Error("请填写有效的采集时间。");
  const values = Object.fromEntries(METRIC_KEYS.map((key) => {
    const value = input[key];
    if (value === null || value === undefined || value === "") return [key, null];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("表现数据应为非负整数，未知项请留空。");
    return [key, value];
  })) as Record<MetricKey, number | null>;
  if (METRIC_KEYS.every((key) => values[key] === null)) throw new Error("请至少填写一项真实表现数据。");
  return { contentId, capturedAt: new Date(capturedAt).toISOString(), ...values };
}
