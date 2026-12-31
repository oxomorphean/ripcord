import type { Plan } from "./plan";

/** What the browser is told about a running plan. Never the grant, keys or provider ids. */
export interface SaleView {
  exit: number;
  firedAt: number;
  price: number;
  level: number;
  zec: string;
  stage: "sell" | "selling" | "pay" | "paying" | "landed" | "review";
  dollars: string | null;
  tx: string | null;
  block: number | null;
  landedAt: number | null;
  code: string | null;
}
export interface PlanView {
  id: string;
  practice: boolean;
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
  /** Practice only: the price is being moved by hand, not by the market. */
  drill: boolean;
  /** Since when the price has been past a level that has not fired yet. */
  crossedAt: number | null;
}
export interface MarketView {
  at: number;
  price: number | null;
  sources: string[];
  /** Whether this server can arm with real ZEC. */
  live: boolean;
  /** Whether this server keeps watching at all. */
  watching: boolean;
}
