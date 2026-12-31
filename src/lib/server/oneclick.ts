import { z } from "zod";
import { DOLLARS, ROOM, ZEC, fromAtomic, type Dollar } from "../plan";
import { DeskError } from "../desk";
import type { FirmOffer, Pair, SwapStatus } from "../hold";
import { getJson } from "./fetch";

/**
 * The 1Click Swap API of NEAR Intents. It needs no key: whoever pays the ZEC to a quote's one-time
 * address gets the dollars sent to the address in that quote, or the ZEC back. With a partner key
 * the swap itself is settled on NEAR's private shard instead of its public one.
 */

const BASE = "https://1click.chaindefuser.com";

const quoteBody = z.looseObject({
  quote: z.looseObject({
    amountIn: z.string().regex(/^\d+$/),
    amountOut: z.string().regex(/^\d+$/),
    minAmountOut: z.string().regex(/^\d+$/),
    amountInUsd: z.coerce.number().optional(),
    timeEstimate: z.number().optional(),
    depositAddress: z.string().optional(),
    deadline: z.string().optional(),
  }),
});

const statusBody = z.looseObject({
  status: z.enum([
    "KNOWN_DEPOSIT_TX",
    "PENDING_DEPOSIT",
    "INCOMPLETE_DEPOSIT",
    "PROCESSING",
    "SUCCESS",
    "REFUNDED",
    "FAILED",
  ]),
  swapDetails: z
    .looseObject({
      amountOut: z.string().nullish(),
      refundReason: z.string().nullish(),
      destinationChainTxHashes: z.array(z.looseObject({ hash: z.string() })).nullish(),
    })
    .nullish(),
});

export interface PublicQuote {
  amountOut: string;
  dollars: number;
  /** What the route keeps, as a percent of the ZEC's value. */
  cost: number;
  /** Seconds from a deposit on the Zcash chain. */
  seconds: number;
}
/** Well-known public addresses. A dry quote needs a valid pair and sends them nothing. */
const SAMPLE: Pair = {
  home: "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1",
  to: "0x8894e0a0c962cb723c1976a4421c95949be2d4e3",
};

/** The ZEC has to reach the Zcash chain and settle there, so the window is generous. */
const WINDOW_MS = 3 * 3_600_000;

export class OneClick {
  constructor(
    private readonly key?: string,
    private readonly base = BASE,
  ) {}

  /** Whether the swap between deposit and payout stays off the public chain. */
  get sealed(): boolean {
    return this.key !== undefined;
  }

  private async call(path: string, body?: unknown): Promise<unknown> {
    const answer = await getJson(this.base + path, {
      method: body === undefined ? "GET" : "POST",
      timeoutMs: 15_000,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (answer.status >= 200 && answer.status < 300) return answer.body;
    throw new DeskError(`oneclick_${answer.status}`, answer.status >= 500 || answer.status === 429);
  }

  private async ask(dry: boolean, amount: bigint, into: Dollar, pair: Pair, room: number) {
    return quoteBody.parse(
      await this.call("/v0/quote", {
        dry,
        swapType: "EXACT_INPUT",
        // In hundredths of a percent.
        slippageTolerance: Math.round(room * 100),
        originAsset: ZEC.assetId,
        depositType: "ORIGIN_CHAIN",
        destinationAsset: DOLLARS[into].assetId,
        amount: amount.toString(),
        refundTo: pair.home,
        refundType: "ORIGIN_CHAIN",
        recipient: pair.to.toLowerCase(),
        recipientType: "DESTINATION_CHAIN",
        deadline: new Date(Date.now() + WINDOW_MS).toISOString(),
        ...(this.sealed ? { confidentiality: "basic" } : {}),
      }),
    ).quote;
  }

  /** A price check against the market price. It reserves nothing and moves nothing. */
  async estimate(amount: bigint, into: Dollar, price: number | null = null): Promise<PublicQuote> {
    const quote = await this.ask(true, amount, into, SAMPLE, ROOM.fall);
    const dollars = Number(fromAtomic(quote.amountOut, DOLLARS[into].decimals));
    // NEAR's own dollar value can lag the market by a minute, which made the route look free.
    const worth = price
      ? Number(fromAtomic(amount.toString(), ZEC.decimals)) * price
      : (quote.amountInUsd ?? 0);
    return {
      amountOut: quote.amountOut,
      dollars,
      cost: worth > 0 ? Math.max(0, (1 - dollars / worth) * 100) : 0,
      seconds: quote.timeEstimate ?? 0,
    };
  }

  /** A real quote with a one-time address. Nothing happens unless someone pays it. */
  async firm(amount: bigint, into: Dollar, pair: Pair, room: number): Promise<FirmOffer> {
    const quote = await this.ask(false, amount, into, pair, room);
    if (!quote.depositAddress || BigInt(quote.amountIn) !== amount)
      throw new DeskError("bad_offer", true);
    return {
      address: quote.depositAddress,
      amountOut: quote.amountOut,
      minOut: quote.minAmountOut,
      deadline: Math.min(
        Date.now() + WINDOW_MS,
        quote.deadline ? Date.parse(quote.deadline) : Infinity,
      ),
      seconds: quote.timeEstimate ?? 0,
    };
  }

  async status(address: string): Promise<SwapStatus> {
    const { status, swapDetails } = statusBody.parse(
      await this.call(`/v0/status?${new URLSearchParams({ depositAddress: address })}`),
    );
    const states = {
      PENDING_DEPOSIT: "unpaid",
      KNOWN_DEPOSIT_TX: "moving",
      PROCESSING: "moving",
      INCOMPLETE_DEPOSIT: "short",
      SUCCESS: "done",
      REFUNDED: "refunded",
      FAILED: "failed",
    } as const;
    return {
      state: states[status],
      amountOut: swapDetails?.amountOut ?? null,
      tx: swapDetails?.destinationChainTxHashes?.at(-1)?.hash ?? null,
    };
  }

  /** Tells 1Click which transaction to look for. Only makes it notice sooner. */
  async submit(address: string, tx: string): Promise<void> {
    await this.call("/v0/deposit/submit", { depositAddress: address, txHash: tx });
  }
}
