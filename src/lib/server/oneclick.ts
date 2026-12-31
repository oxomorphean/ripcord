import { z } from "zod";
import { DOLLARS, ZEC, fromAtomic, type Dollar } from "../plan";
import { getJson } from "./fetch";

/** Public 1Click quotes. No key, and a dry quote reserves nothing and moves nothing. */

const quoteBody = z.looseObject({
  quote: z.looseObject({
    amountIn: z.string(),
    amountOut: z.string(),
    amountInUsd: z.coerce.number().optional(),
    amountOutUsd: z.coerce.number().optional(),
    timeEstimate: z.number().optional(),
  }),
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
const SAMPLE_ZCASH = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";
const SAMPLE_BSC = "0x8894e0a0c962cb723c1976a4421c95949be2d4e3";

export async function publicQuote(
  amount: bigint,
  into: Dollar,
  now = Date.now(),
): Promise<PublicQuote> {
  const { status, body } = await getJson("https://1click.chaindefuser.com/v0/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    timeoutMs: 15_000,
    body: JSON.stringify({
      dry: true,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      originAsset: ZEC.assetId,
      depositType: "ORIGIN_CHAIN",
      destinationAsset: DOLLARS[into].assetId,
      amount: amount.toString(),
      refundTo: SAMPLE_ZCASH,
      refundType: "ORIGIN_CHAIN",
      recipient: SAMPLE_BSC,
      recipientType: "DESTINATION_CHAIN",
      deadline: new Date(now + 3 * 3_600_000).toISOString(),
    }),
  });
  if (status !== 200 && status !== 201) throw new Error(`quote_${status}`);
  const { quote } = quoteBody.parse(body);
  const dollars = Number(fromAtomic(quote.amountOut, DOLLARS[into].decimals));
  const worth = quote.amountInUsd ?? 0;
  return {
    amountOut: quote.amountOut,
    dollars,
    cost: worth > 0 ? Math.max(0, (1 - dollars / worth) * 100) : 0,
    seconds: quote.timeEstimate ?? 0,
  };
}
