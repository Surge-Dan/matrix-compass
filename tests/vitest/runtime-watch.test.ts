import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
it("excludes generated downloads and browser traces from Windows development watching", async () => {
  const config = await readFile(new URL("../../vite.config.ts", import.meta.url), "utf8");
  for (const pattern of ["**/outputs/**", "**/test-results/**", "**/playwright-report/**"]) expect(config).toContain(pattern);
});
