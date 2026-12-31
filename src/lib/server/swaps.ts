import { DeskError } from "../desk";
import type { Pair, SwapStatus } from "../hold";
import { addressProblem, type Dollar } from "../plan";
import { Refusal } from "../refusal";
import type { SignedQuote } from "../signed";
import type { OneClick } from "./oneclick";

/**
 * Passes swap requests from a page on to 1Click and keeps nothing. A request holds an amount and two
 * addresses, and comes when the owner sells, not before. It never holds a price level.
 *
 * Quotes go through untouched. The page checks NEAR's signature on them and does not trust this.
 */
export class SwapRelay {
  constructor(private readonly oneclick: OneClick) {}

  async firm(amount: bigint, into: Dollar, pair: Pair, room: number): Promise<SignedQuote> {
    const problem = await addressProblem(pair.to, pair.home);
    if (problem) throw new Refusal(problem);
    return routed(() => this.oneclick.firm(amount, into, pair, room));
  }

  async status(address: string): Promise<SwapStatus> {
    return this.oneclick.status(address);
  }

  async submit(address: string, tx: string): Promise<void> {
    await this.oneclick.submit(address, tx);
  }
}

/** Tells an amount or address NEAR will not take apart from a quote that is only missing now. */
export async function routed<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DeskError && !error.retryable) throw new Refusal("route_refused");
    throw new Refusal("no_quote", 503);
  }
}
