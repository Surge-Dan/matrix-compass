import type { DatabaseClient } from "../repositories/database";
import { loadRuntimeEnvironment } from "../../app/api/health/route";
import { resolveRuntimeConfig } from "../runtime/mode";

export function localJson(data: unknown, status = 200) {
  return Response.json({ data }, { status, headers: { "cache-control": "no-store" } });
}
export async function withLocalDatabase(request: Request, handler: (request: Request, database: DatabaseClient | undefined) => Promise<Response>) {
  const bindings = await loadRuntimeEnvironment(async () => {
    const { env } = await import("cloudflare:workers");
    return env as unknown as Record<string, string | undefined>;
  }, process.env);
  const runtime = resolveRuntimeConfig(bindings, process.env.NODE_ENV);
  if (runtime.readOnly) return localJson({ message: "演示环境不支持修改本地数据，请启动本地模式。" }, 403);
  return handler(request, (bindings as unknown as { DB?: DatabaseClient }).DB);
}
