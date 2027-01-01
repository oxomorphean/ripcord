import { DeskError } from "../desk";
import { Refusal } from "../refusal";
import { agents } from "./app";
import { readUpTo } from "./fetch";
import type { Service } from "./service";

const HEADERS = { "Cache-Control": "no-store" };

export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/**
 * An answer that is the same for everybody. A host with a cache in front of it, like Vercel, may hand
 * it out for this many seconds, and then hears less often who is watching. Browsers keep nothing.
 */
export function shared(body: unknown, seconds: number): Response {
  const headers = { "Cache-Control": `public, max-age=0, must-revalidate, s-maxage=${seconds}` };
  return Response.json(body, { headers });
}

/** Turns every failure into a short code. Nothing internal ever reaches the browser or the log. */
export async function answer(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refusal) return reply({ error: error.code }, error.status);
    if (error instanceof DeskError)
      return reply({ error: error.code }, error.retryable ? 503 : 409);
    console.error("[ripcord] request failed:", error instanceof Error ? error.name : "unknown");
    return reply({ error: "server_error" }, 500);
  }
}

/** Reads a small JSON body sent by this site's own pages. */
export async function readBody(request: Request, most = 20_000): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new Refusal("not_json", 415);
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new Refusal("other_site", 403);
  const text = await readUpTo(request, most).catch(() => {
    throw new Refusal("too_large", 413);
  });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Refusal("not_json");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body))
    throw new Refusal("not_json");
  return body as Record<string, unknown>;
}

/** The browser that armed a plan holds its token. A wrong id and a wrong token look the same. */
export function open(request: Request, id: string): Service {
  const token = /^Bearer ([\w-]{20,100})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const current = agents();
  if (!token || !current.allowed(id, token)) throw new Refusal("not_found", 404);
  return current;
}

const seen = new Map<string, { count: number; until: number }>();

/** A plain per-address limit for the calls that create something or reach another service. */
export function limit(request: Request, name: string, most: number, perMs = 60_000) {
  const who = request.headers.get("x-forwarded-for")?.split(",").at(-1)!.trim() ?? "local";
  const now = Date.now();
  if (seen.size > 5_000) for (const [key, entry] of seen) if (entry.until < now) seen.delete(key);
  const key = `${name}:${who}`;
  const entry = seen.get(key);
  if (!entry || entry.until < now) seen.set(key, { count: 1, until: now + perMs });
  else if ((entry.count += 1) > most) throw new Refusal("slow_down", 429);
}
