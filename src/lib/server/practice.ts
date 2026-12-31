import { DOLLARS, type Dollar } from "../plan";
import type { Desk, Operation, PayRequest, SwapRequest } from "./desk";

/** What the public route kept on a 10 ZEC quote on 31 December 2026, used when no quote answers. */
export const USUAL_COST = 0.7;

export interface PracticeBook {
  zec: bigint;
  dollars: bigint;
  operations: Record<string, { kind: "swap" | "pay"; out: string; readyAt: number }>;
}

/**
 * Stands in for NEAR Intents when there is no partner key. It prices with the real market and keeps
 * its own book, but nothing leaves it: no ZEC is taken and no transaction exists.
 */
export class PracticeDesk implements Desk {
  readonly practice = true;
  constructor(
    private readonly book: PracticeBook,
    private readonly save: (book: PracticeBook) => void,
    private readonly cost: (amount: bigint, into: Dollar) => Promise<number> = async () =>
      USUAL_COST,
    private readonly clock: () => number = Date.now,
  ) {}

  async quote(amount: bigint, into: Dollar, price: number): Promise<bigint> {
    const kept = 1 - (await this.cost(amount, into)) / 100;
    const micro = BigInt(Math.round(price * kept * 1e6));
    // ZEC has 8 decimals and the dollar tokens 18, so 10^10 lifts one to the other.
    return (amount * micro * 10n ** BigInt(DOLLARS[into].decimals - 8)) / 1_000_000n;
  }

  async swap(request: SwapRequest): Promise<Operation> {
    const known = this.book.operations[request.key];
    if (!known) {
      if (request.amount > this.book.zec)
        return { id: request.key, status: "failed", code: "insufficient_balance", neverRan: true };
      const out = (request.minOut * 1000n) / 970n;
      this.book.zec -= request.amount;
      this.book.operations[request.key] = {
        kind: "swap",
        out: out.toString(),
        readyAt: this.clock() + 6_000,
      };
      this.save(this.book);
    }
    return this.follow(request.key);
  }

  async pay(request: PayRequest): Promise<Operation> {
    if (!this.book.operations[request.key]) {
      const held = request.asset === "ZEC" ? this.book.zec : this.book.dollars;
      if (request.amount > held)
        return { id: request.key, status: "failed", code: "insufficient_balance", neverRan: true };
      if (request.asset === "ZEC") this.book.zec -= request.amount;
      else this.book.dollars -= request.amount;
      this.book.operations[request.key] = {
        kind: "pay",
        out: request.amount.toString(),
        readyAt: this.clock() + 12_000,
      };
      this.save(this.book);
    }
    return this.follow(request.key);
  }

  async follow(id: string): Promise<Operation> {
    const operation = this.book.operations[id];
    if (!operation) return { id, status: "unknown" };
    if (this.clock() < operation.readyAt) return { id, status: "waiting" };
    if (operation.kind === "swap" && operation.readyAt > 0) {
      this.book.dollars += BigInt(operation.out);
      operation.readyAt = 0;
      this.save(this.book);
    }
    return { id, status: "done", amountOut: BigInt(operation.out) };
  }

  async balance(asset: "ZEC" | Dollar): Promise<bigint> {
    return asset === "ZEC" ? this.book.zec : this.book.dollars;
  }
}
