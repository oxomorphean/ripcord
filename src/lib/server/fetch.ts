/** Stops reading at the limit, so a broken or hostile answer cannot fill the memory. */
export async function readUpTo(response: Response | Request, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("response_too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
}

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
  const text = await readUpTo(response, maxBytes);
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
