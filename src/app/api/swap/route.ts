import { z } from "zod";
import { checkZcash } from "@/lib/address";
import { app } from "@/lib/server/app";
import { findPayout } from "@/lib/server/bsc";
import { answer, limit, readBody, reply } from "@/lib/server/http";
import { Refusal } from "@/lib/refusal";

const into = z.enum(["USDT", "USDC"]);
const pair = z.object({ to: z.string().max(60), home: z.string().max(400) });
const amount = z
  .string()
  .regex(/^[1-9]\d{0,15}$/)
  .transform(BigInt);
const address = z.string().max(60);
const asks = z.discriminatedUnion("ask", [
  z.object({ ask: z.literal("estimate"), amount, into, pair }),
  z.object({ ask: z.literal("firm"), amount, into, pair }),
  z.object({ ask: z.literal("status"), address }),
  z.object({ ask: z.literal("submit"), address, tx: z.string().regex(/^[0-9a-fA-F]{64}$/) }),
  z.object({ ask: z.literal("payout"), tx: z.string().max(80), into, to: z.string().max(60) }),
]);

/**
 * Relays one step of a wallet sale and forgets it. Addresses travel in the body, because paths and
 * query strings end up in access logs.
 */
export function POST(request: Request) {
  return answer(async () => {
    const parsed = asks.safeParse(await readBody(request, 2_000));
    if (!parsed.success) throw new Refusal("bad_request");
    const { data } = parsed;
    const { swaps } = app();
    limit(request, `swap-${data.ask}`, data.ask === "status" || data.ask === "payout" ? 120 : 20);
    if ("address" in data && (await checkZcash(data.address)) !== "transparent")
      throw new Refusal("bad_request");
    switch (data.ask) {
      case "estimate":
        await swaps.estimate(data.amount, data.into, data.pair);
        return reply({});
      case "firm":
        return reply(await swaps.firm(data.amount, data.into, data.pair));
      case "status":
        return reply(await swaps.status(data.address));
      case "submit":
        await swaps.submit(data.address, data.tx);
        return reply({});
      case "payout": {
        const found = await findPayout(data.tx, data.into, data.to);
        return reply({ block: found?.block ?? null });
      }
    }
  });
}
