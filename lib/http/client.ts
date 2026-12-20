export async function readApiData<T>(response: Response): Promise<T> {
  const body = await response.json() as { data?: T; error?: { message?: string } };
  if (!response.ok || body.data === undefined) {
    const detail = typeof body.data === "object" && body.data !== null ? Reflect.get(body.data, "message") : undefined;
    const message = typeof detail === "string" ? detail : body.error?.message;
    throw new Error(typeof message === "string" && /[\u4e00-\u9fff]/.test(message) ? message : "暂时无法完成操作，请检查本地服务后重试。");
  }
  return body.data;
}

export function safeClientError(reason: unknown, fallback = "暂时无法完成操作，请检查本地服务后重试。") {
  return reason instanceof Error && /[\u4e00-\u9fff]/.test(reason.message) ? reason.message : fallback;
}
