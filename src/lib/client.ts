import type { Plan } from "./plan";
import { Refusal } from "./refusal";
import type { SignedQuote } from "./signed";
import { PRICE_MS, type MarketView, type PlanView } from "./view";

/**
 * Calls from the page to its own server. Every failure becomes a short code. A network that hangs is
 * one too: the page cannot look at the price while it waits for an answer that never comes.
 */
async function call<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string; patience?: number } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      cache: "no-store",
      headers: {
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.patience ?? 60_000),
    });
  } catch {
    throw new Refusal("offline");
  }
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  // A connection cut halfway gives a good status and no body. That is not an answer.
  if (!response.ok || body === null) throw new Refusal(body?.error ?? "other");
  return body as T;
}

export interface Ticket {
  id: string;
  token: string;
}
export interface OwnerKey {
  type: "passkey";
  credential_id: string;
  public_key: string;
}
export interface Prepared {
  view: PlanView;
  token: string;
  /** NEAR's own description of what is about to be signed. */
  summary: string | null;
  terms: { name: string; url: string }[];
  intent: { intent: { standard: string; payload: unknown } };
}
/** What the route keeps, in percent, and how long it takes, when no live quote says so. */
export const USUAL = { cost: 0.8, seconds: 460 };
export interface RouteQuote {
  cost: number;
  seconds: number;
  signed: SignedQuote;
}

/**
 * The nearest of 1, 2, 5, 10, 20, 50 and so on. From 200 ZEC up it is one leading digit, because the
 * route stops taking sales somewhere under a thousand and a coarse guess would be wrong about it.
 */
export function roundSize(zec: number): number {
  if (zec >= 200) return Number(zec.toPrecision(1));
  const base = 10 ** Math.floor(Math.log10(zec));
  const step = [1, 2, 5, 10].reduce((best, next) =>
    Math.abs(Math.log(zec / base / next)) < Math.abs(Math.log(zec / base / best)) ? next : best,
  );
  return Number((step * base).toPrecision(1));
}

/** The server asks NEAR about nothing smaller, in ZEC. */
export const LEAST_QUOTE = 0.001;

/**
 * The header and the plan both want the price. One question answers both, so a page with a plan asks
 * exactly as often as a page without one.
 */
const SAME_PRICE_MS = PRICE_MS - 1_000;
let asked: { at: number; answer: Promise<MarketView> } | null = null;
function market(): Promise<MarketView> {
  if (!asked || Date.now() - asked.at > SAME_PRICE_MS || Date.now() < asked.at) {
    const answer = call<MarketView>("/api/market", { patience: 8_000 });
    asked = { at: Date.now(), answer };
    // A failure is not worth sharing.
    answer.catch(() => (asked = null));
  }
  return asked.answer;
}

export const api = {
  market,
  /** Asks for a round size near the real one: the cost hardly changes, and the size stays private. */
  quote: (zec: number, into: string) =>
    call<RouteQuote>(`/api/quote?zec=${roundSize(zec)}&into=${into}`, { patience: 20_000 }),
  prepare: (plan: Plan, returnTo: string, owner: OwnerKey) =>
    call<Prepared>("/api/plans", { method: "POST", body: { plan, returnTo, owner } }),
  swap: <T>(ask: string, body: object) =>
    call<T>("/api/swap", { method: "POST", body: { ask, ...body }, patience: 20_000 }),
  sell: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/sell`, { method: "POST", token }),
  sign: ({ id, token }: Ticket, signed_data: unknown) =>
    call<PlanView>(`/api/plans/${id}/sign`, {
      method: "POST",
      token,
      body: { signed_data, accepted: true },
    }),
  read: ({ id, token }: Ticket) => call<PlanView>(`/api/plans/${id}`, { token }),
  stop: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/stop`, { method: "POST", token }),
};
