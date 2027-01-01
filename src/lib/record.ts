import type { Plan } from "./plan";
import type { WatchState } from "./engine";
import type { PracticeBook } from "./practice";
import type { SignedQuote } from "./signed";

/**
 * Everything kept about one plan: encrypted on the server for plans that sell on their own, in the
 * owner's browser for the rest.
 */

type Stage =
  /** Wallet plans: waiting for the owner to pay an offer. */
  | "ask"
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

/** A one-time address that turns ZEC into dollars at the owner's address. */
export interface Offer {
  address: string;
  at: number;
  /** Atomic ZEC it was quoted for. A sale can get smaller after that. */
  amount?: string;
  out: string;
  minOut: string;
  seconds: number;
  /** The page told NEAR which transaction pays it. */
  told?: boolean;
  /** NEAR's signed quote, for a dispute. */
  proof?: SignedQuote;
}

export interface Sale {
  exit: number;
  firedAt: number;
  price: number;
  level: number;
  /** Atomic ZEC. */
  amount: string;
  /** The owner pulled the cord; no level was crossed. */
  manual: boolean;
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
  /** Wallet plans only. */
  offers: Offer[];
  /** A wallet window was opened for this sale and has not answered yet. */
  walletOpen?: boolean;
  /** One was opened at some point, also when it was turned down. */
  walletAsked?: boolean;
  /** Atomic ZEC of this sale that stays with its owner: fees, or more than the wallet can send. */
  spared?: string;
  /** How many payments NEAR sent back. The chains show each of them for good. */
  returned?: number;
  /** When its owner chose to sell what came back, so that they have as long as the first time. */
  againAt?: number;
  paid: {
    address: string;
    at: number;
    /** Null when the owner said so and the wallet did not. */
    tx: string | null;
    /** 1Click has seen the payment. */
    seen?: boolean;
    doneAt?: number;
    /** Since when 1Click says that the swap failed. */
    failedAt?: number;
  } | null;
}

export interface GoingBack {
  why: "stopped" | "expired" | "finished";
  amount: string | null;
  /** What has already landed at home. More than the signed limit goes in several payments. */
  sent?: string;
  leg: Leg;
  stage: "send" | "sending" | "landed" | "review";
  tx: string | null;
  nextAt: number;
  code: string | null;
}

type Life = "signing" | "funding" | "watching" | "returning" | "done" | "review";

export interface PlanRecord {
  v: 1;
  id: string;
  practice: boolean;
  /** The ZEC stays in the owner's wallet and the owner approves each sale. */
  wallet: boolean;
  life: Life;
  plan: Plan;
  /** Where unsold or refunded ZEC goes back to. Null only in practice. */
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
    /** How many addresses were asked for. Each takes one payment, so the rest needs another. */
    deposits: number;
    /** An address is out that nobody has paid yet. */
    expecting: boolean;
    /** When NEAR called the latest deposit finished. */
    depositedAt?: number;
    /** True once nothing can arrive at the deposit address any more. */
    depositClosed: boolean;
    /** What NEAR said the owner was about to sign, and when the owner accepted it. */
    summary: string | null;
    acceptedAt: number | null;
    code: string | null;
    /** Atomic ZEC that came on top of what the plan may sell. It goes home at the end. */
    extra?: string;
    /** When to look again for the rest of a deposit that fell short. */
    lookAt: number;
  } | null;
  book: PracticeBook | null;
  /** Wallet plans: an address that was on screen when the plan ended. Someone may have paid it. */
  stray?: string | null;
  /** Practice only: a made-up move that carries the price through the plan's levels. */
  drill?: { at: number; from: number; to: number; ms: number; after: boolean } | null;
}
