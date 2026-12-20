import { describe, expect, it } from "vitest";
import { normalizeImportDate } from "../../lib/imports/dates";

describe("spreadsheet date normalization", () => {
  it("reads Feishu Excel serials as Chinese wall-clock dates", () => {
    expect(normalizeImportDate("45521")).toBe("2024-08-17T00:00:00.000+08:00");
    expect(normalizeImportDate("45521.5")).toBe("2024-08-17T12:00:00.000+08:00");
  });
  it("honors the workbook's 1904 date system", () => {
    expect(normalizeImportDate("0", true)).toBe("1904-01-01T00:00:00.000+08:00");
    expect(normalizeImportDate("44059", true)).toBe(normalizeImportDate("45521"));
  });
  it("normalizes local date text while preserving explicit timezones", () => {
    expect(normalizeImportDate("2026年10月24日 9:30")).toBe("2026-10-24T09:30:00+08:00");
    expect(normalizeImportDate("2026-10-24T01:30:00Z")).toBe("2026-10-24T01:30:00Z");
    expect(normalizeImportDate("")).toBeNull();
  });
});
