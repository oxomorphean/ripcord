import type { Plan } from "./plan";
import type { MarketView, PlanView } from "./view";

/** Calls from the page to its own server. Every failure becomes a short code. */
export class CallError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function call<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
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
    });
  } catch {
    throw new CallError("offline");
  }
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new CallError(body?.error ?? "other");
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
export interface RouteQuote {
  cost: number;
  seconds: number;
}

export const api = {
  market: () => call<MarketView>("/api/market"),
  quote: (zec: number, into: string) =>
    call<RouteQuote>(`/api/quote?zec=${Number(zec.toPrecision(2))}&into=${into}`),
  practise: (plan: Plan) =>
    call<{ view: PlanView; token: string }>("/api/plans", {
      method: "POST",
      body: { practice: true, plan },
    }),
  prepare: (plan: Plan, returnTo: string, owner: OwnerKey) =>
    call<Prepared>("/api/plans", { method: "POST", body: { plan, returnTo, owner } }),
  hold: (plan: Plan, returnTo: string) =>
    call<{ view: PlanView; token: string }>("/api/plans", {
      method: "POST",
      body: { wallet: true, plan, returnTo },
    }),
  offer: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/offer`, { method: "POST", token }),
  paid: ({ id, token }: Ticket, tx: string | null) =>
    call<PlanView>(`/api/plans/${id}/paid`, { method: "POST", token, body: { tx } }),
  sell: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/sell`, { method: "POST", token }),
  sign: ({ id, token }: Ticket, signed_data: unknown) =>
    call<PlanView>(`/api/plans/${id}/sign`, {
      method: "POST",
      token,
      body: { signed_data, accepted: true },
    }),
  read: ({ id, token }: Ticket) => call<PlanView>(`/api/plans/${id}`, { token }),
  drill: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/drill`, { method: "POST", token }),
  stop: ({ id, token }: Ticket) =>
    call<PlanView>(`/api/plans/${id}/stop`, { method: "POST", token }),
};
