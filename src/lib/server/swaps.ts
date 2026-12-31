import { DeskError } from "../desk";
import type { FirmOffer, Pair, Swaps, SwapStatus } from "../hold";
import { addressProblem, type Dollar } from "../plan";
import { Refusal } from "../refusal";
import type { OneClick } from "./oneclick";

/**
 * Passes swap requests from a page on to 1Click and keeps nothing. A request holds an amount and two
 * addresses. It comes once at arming, to check that the route takes them, and again when the owner
 * sells. It never holds a price level.
 */
export class SwapRelay implements Swaps {
  constructor(private readonly oneclick: OneClick) {}

  async estimate(amount: bigint, into: Dollar, pair: Pair): Promise<void> {
    await this.ask(pair, () => this.oneclick.estimate(amount, into, pair));
  }

  async firm(amount: bigint, into: Dollar, pair: Pair): Promise<FirmOffer> {
    return this.ask(pair, () => this.oneclick.firm(amount, into, pair));
  }

  async status(address: string): Promise<SwapStatus> {
    return this.oneclick.status(address);
  }

  async submit(address: string, tx: string): Promise<void> {
    await this.oneclick.submit(address, tx);
  }

  private async ask<T>(pair: Pair, work: () => Promise<T>): Promise<T> {
    const problem = await addressProblem(pair.to, pair.home);
    if (problem) throw new Refusal(problem);
    try {
      return await work();
    } catch (error) {
      if (error instanceof DeskError && !error.retryable) throw new Refusal("route_refused");
      throw new Refusal("no_quote", 503);
    }
  }
}
