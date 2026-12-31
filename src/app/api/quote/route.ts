import { LEAST_QUOTE } from "@/lib/client";
import { zecToAtomic } from "@/lib/plan";
import { answer, limit, reply } from "@/lib/server/http";
import { app } from "@/lib/server/app";
import type { PublicQuote } from "@/lib/server/oneclick";
import { routed } from "@/lib/server/swaps";
import { Refusal } from "@/lib/refusal";

export const dynamic = "force-dynamic";

const kept = new Map<string, { at: number; quote: PublicQuote }>();

/** What selling this much ZEC would cost right now, from a live quote that moves nothing. */
export function GET(request: Request) {
  return answer(async () => {
    const query = new URL(request.url).searchParams;
    const zec = Number(query.get("zec"));
    const into = query.get("into") === "USDC" ? "USDC" : "USDT";
    if (!(zec >= LEAST_QUOTE && zec <= 100_000)) throw new Refusal("bad_amount");
    // Two digits are plenty for a cost, and keep the exact size out of the request that leaves here.
    const rounded = Number(zec.toPrecision(2));
    const key = `${into}:${rounded}`;
    const known = kept.get(key);
    if (known && Date.now() - known.at < 60_000) return reply(known.quote);
    limit(request, "quote", 30);
    const { price } = await app().feed.read();
    const quote = await routed(() => app().oneclick.estimate(zecToAtomic(rounded), into, price));
    if (kept.size > 200) kept.clear();
    kept.set(key, { at: Date.now(), quote });
    return reply(quote);
  });
}
