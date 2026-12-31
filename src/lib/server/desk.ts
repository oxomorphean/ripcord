import type { Dollar } from "../plan";

/**
 * What the watcher needs from whoever holds the ZEC. The live desk talks to the NEAR Intents Agent
 * API; the practice desk prices with live public quotes and moves nothing.
 */

export type OperationStatus =
  | "waiting"
  /** Sent, or maybe sent. Only ever followed, never repeated. */
  | "unknown"
  | "done"
  | "failed"
  | "review";

export interface Operation {
  id: string;
  status: OperationStatus;
  amountOut?: bigint;
  tx?: string;
  code?: string;
  /** The provider proved that nothing ran, so the same work may be sent under a new key. */
  neverRan?: boolean;
}

export interface SwapRequest {
  key: string;
  amount: bigint;
  into: Dollar;
  minOut: bigint;
}
export interface PayRequest {
  key: string;
  asset: "ZEC" | Dollar;
  amount: bigint;
  recipient: string;
}

export class DeskError extends Error {
  constructor(
    readonly code: string,
    /** The identical request may succeed later. It may also already have taken effect. */
    readonly retryable: boolean,
    readonly retryAfterMs = 5_000,
  ) {
    super(code);
  }
}

export interface Desk {
  readonly practice: boolean;
  quote(amount: bigint, into: Dollar, price: number): Promise<bigint>;
  swap(request: SwapRequest): Promise<Operation>;
  pay(request: PayRequest): Promise<Operation>;
  follow(id: string): Promise<Operation>;
  balance(asset: "ZEC" | Dollar): Promise<bigint>;
}
