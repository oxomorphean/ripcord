import type { Plan } from "../plan";
import type { WatchState } from "../engine";
import type { PracticeBook } from "./practice";

/** Everything the server keeps about one plan. It is written to disk encrypted, as a whole. */

export type Stage =
  | "sell"
  | "selling"
  | "pay"
  | "paying"
  | "landed"
  /** A person has to look. Nothing is retried from here. */
  | "review";

export interface Leg {
  key: string | null;
  id: string | null;
  tries: number;
}

export interface Sale {
  exit: number;
  firedAt: number;
  price: number;
  level: number;
  /** Atomic ZEC. */
  amount: string;
  stage: Stage;
  swap: Leg & { minOut: string | null };
  /** Atomic dollars the swap delivered. */
  received: string | null;
  pay: Leg;
  tx: string | null;
  /** The BNB Chain block, once the payout has been read back from the chain. */
  block: number | null;
  landedAt: number | null;
  nextAt: number;
  code: string | null;
}

export interface GoingBack {
  why: "stopped" | "expired" | "finished";
  amount: string | null;
  leg: Leg;
  stage: "send" | "sending" | "landed" | "review";
  tx: string | null;
  nextAt: number;
  code: string | null;
}

export type Life = "signing" | "funding" | "watching" | "returning" | "done" | "review";

export interface PlanRecord {
  v: 1;
  id: string;
  practice: boolean;
  life: Life;
  plan: Plan;
  /** Where unsold ZEC goes back to. Null only in practice. */
  returnTo: string | null;
  createdAt: number;
  expiresAt: number;
  watch: WatchState;
  /** Atomic ZEC credited at the start, and what has not been committed to a sale. */
  held: string;
  remaining: string;
  sales: Sale[];
  back: GoingBack | null;
  agent: {
    id: string;
    grant: string;
    createId: string;
    submitted: boolean;
    depositKey: string;
    depositId: string | null;
    depositAddress: string | null;
    minDeposit: string | null;
    /** True once nothing can arrive at the deposit address any more. */
    depositClosed: boolean;
    /** What NEAR said the owner was about to sign, and when the owner accepted it. */
    summary: string | null;
    acceptedAt: number | null;
    code: string | null;
  } | null;
  book: PracticeBook | null;
  /** Practice only: a made-up move that carries the price through the plan's levels. */
  drill?: { at: number; from: number; to: number; ms: number; after: boolean } | null;
}
