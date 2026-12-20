/** Local-only data must not be writable by an unrelated website. */
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== new URL(request.url).origin)) {
    throw new Error("拒绝跨站操作，请在创作基地页面内重试。");
  }
}
