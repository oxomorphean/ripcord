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
  /** Wallet plans: the one-time address that is good to pay right now. */
  offer: { address: string; dollars: string; least: string; until: number; seconds: number } | null;
}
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

/** Closer than this to a level, a page looks at the price as often as it can. */
const NEAR = 0.025;

/**
 * How long a page may wait before it looks at the plan again. A page may stay open for weeks, so it
 * asks rarely while nothing can happen and often once a level is near or a sale is under way.
 */
export function pace(view: PlanView): number {
  if (view.drill) return 1_000;
  const fired = new Set(view.sales.map((sale) => sale.exit));
  const near = view.levels.some(
    (level, i) => !fired.has(i) && Math.abs(level / view.price - 1) < NEAR,
  );
  const busy = view.sales.some((sale) => sale.stage !== "landed" && sale.stage !== "review");
  return near || busy || view.crossedAt !== null || view.life !== "watching" ? 2_500 : 8_000;
}
