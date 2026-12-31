/** Every outside call goes through here: a hard timeout, a size limit and no surprises. */
export async function getJson(
  url: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const { timeoutMs = 8_000, maxBytes = 4_000_000, ...rest } = init;
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    ...rest,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (text.length > maxBytes) throw new Error("response_too_large");
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error("response_not_json");
    }
  }
  return { status: response.status, body, headers: response.headers };
}
