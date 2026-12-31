import type { SignedQuote } from "./signed";
import type { Plan } from "./plan";

/** What the browser is told about a running plan. Never the grant, keys or provider ids. */
export interface SaleView {
  exit: number;
  firedAt: number;
  price: number;
  level: number;
  zec: string;
  manual: boolean;
  stage: "ask" | "sell" | "selling" | "pay" | "paying" | "landed" | "review";
  dollars: string | null;
  /** Wallet plans: what the latest quote promises, until the dollars are there. */
  expected: string | null;
  tx: string | null;
  block: number | null;
  landedAt: number | null;
  code: string | null;
  /** Wallet plans: when it was paid, and how long the route said it takes. */
  way: { at: number; seconds: number } | null;
  /** Wallet plans: the address the owner says is paid, while nobody has seen the payment yet. */
  unseen: string | null;
  /** Wallet plans: a wallet window was opened for this sale and has not answered. */
  walletOpen: boolean;
  /** Wallet plans: how many payments for this sale NEAR sent back. */
  returned: number;
  /** Wallet plans: NEAR's signed quote, once the owner may have to show it to somebody. */
  proof: SignedQuote | null;
  /** Wallet plans: the one-time address that is good to pay right now. */
  offer: { address: string; dollars: string; least: string; until: number; seconds: number } | null;
}
/** Paid for, but no dollars came of it. */
export const unsold = ({ code }: SaleView) => code === "refunded" || code === "swap_failed";
/** What a sale brings in: the real dollars, else the latest quote, else the price less the route. */
export function worth(sale: SaleView, cost: number): number {
  return Number(sale.dollars ?? sale.expected ?? Number(sale.zec) * sale.price * (1 - cost / 100));
}
export interface PlanView {
  id: string;
  practice: boolean;
  /** The ZEC stays in the owner's wallet and the owner approves each sale. */
  wallet: boolean;
  life: "signing" | "funding" | "watching" | "returning" | "done" | "review";
  plan: Plan;
  returnTo: string | null;
  createdAt: number;
  expiresAt: number;
  reference: number;
  peak: number;
  levels: number[];
  price: number;
  priceAt: number;
  zec: string;
  left: string;
  sales: SaleView[];
  back: {
    why: "stopped" | "expired" | "finished";
    stage: "send" | "sending" | "landed" | "review";
    zec: string | null;
    tx: string | null;
  } | null;
  deposit: { address: string; least: string | null } | null;
  code: string | null;
  /** Wallet plans: the plan ended while this address was on screen, so it may have been paid. */
  stray: string | null;
  /** Practice only: the price is being moved by hand, not by the market. */
  drill: boolean;
  /** Since when the price has been past a level that has not fired yet. */
  crossedAt: number | null;
}
export interface MarketView {
  at: number;
  price: number | null;
  sources: string[];
  /** Whether this server can sell on its own, through the Agent API. */
  live: boolean;
  /** Whether wallet sales settle on NEAR's private shard. Without a partner key they are public. */
  sealed: boolean;
}

/** What anybody can read off the two chains. */
export interface Traces {
  zec: number;
  /** ZEC that NEAR sent back. */
  back: number;
  dollars: number | null;
  /** ZEC payments, and dollar payouts. */
  payments: number;
  payouts: number;
}

/** What the chains show of a plan so far, or before its first sale what they would show. */
export function traces(
  plan: Plan,
  view: PlanView | null,
  levels: readonly { index: number; dollars: number | null }[],
  cost: number,
  /** The ZEC stays in the wallet until each sale. Otherwise one payment funds all of them. */
  kept: boolean,
): Traces {
  const sales = view && !view.practice ? view.sales : [];
  const paid = sales.filter((x) => x.stage !== "ask" && !x.unseen && x.code !== "refunded");
  const returns = sales.reduce((sum, sale) => sum + sale.returned, 0);
  const paidOut = paid.filter((sale) => !unsold(sale));
  const back = sales.reduce((sum, sale) => sum + sale.returned * Number(sale.zec), 0);
  const real = paid.length + returns > 0;
  const side = plan.exits[0]?.side;
  const exits = plan.exits.map((exit, index) => ({ ...exit, index }));
  const planned = exits.filter((exit) => exit.side === side);
  const share = Math.min(
    100,
    planned.reduce((sum, exit) => sum + exit.share, 0),
  );
  const parts = real ? paid.length : planned.length;
  const payouts = real ? paidOut.length : planned.length;
  const worths = real
    ? paidOut.map((sale) => worth(sale, cost))
    : planned.map(({ index }) => levels.find((level) => level.index === index)?.dollars ?? null);
  const known = worths.filter((money) => money !== null);
  const sold = real
    ? paid.reduce((sum, sale) => sum + Number(sale.zec), back)
    : ((plan.amount ?? 0) * share) / 100;
  return {
    zec: Number((kept ? sold : (plan.amount ?? 0)).toFixed(8)),
    back: Number(back.toFixed(8)),
    dollars: known.length ? known.reduce((sum, money) => sum + money, 0) : null,
    payments: kept ? parts + returns : 1,
    payouts,
  };
}

/** How often any open page asks for the price, with a plan or without one. */
export const PRICE_MS = 5_000;

/**
 * How long a page waits before it looks at the plan again. While it watches, that is always the same:
 * asking faster near a level, or once it breaks, would tell the server where the level is. A sale
 * counts from the moment the server was asked for an address.
 */
export function pace(view: PlanView): number {
  if (view.drill) return 1_000;
  const selling = view.sales.some((sale) =>
    sale.stage === "ask" ? sale.offer : sale.stage !== "landed" && sale.stage !== "review",
  );
  return selling || view.life !== "watching" ? 2_500 : PRICE_MS;
}
