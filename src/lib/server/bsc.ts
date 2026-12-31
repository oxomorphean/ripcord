import { z } from "zod";
import { DOLLARS, type Dollar } from "../plan";
import { getJson } from "./fetch";

/**
 * Reads a payout back from BNB Chain itself, so "landed" rests on the chain and not on what the
 * provider reported.
 */

const RPCS = ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"];
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const receiptBody = z.looseObject({
  result: z
    .looseObject({
      status: z.string(),
      blockNumber: z.string(),
      logs: z.array(
        z.looseObject({ address: z.string(), topics: z.array(z.string()), data: z.string() }),
      ),
    })
    .nullable()
    .optional(),
});

export interface Payout {
  block: number;
  amount: bigint;
}

export function payoutIn(receipt: unknown, into: Dollar, recipient: string): Payout | null {
  const { result } = receiptBody.parse(receipt);
  if (!result || result.status !== "0x1") return null;
  const to = `0x${recipient.slice(2).toLowerCase().padStart(64, "0")}`;
  const amount = result.logs
    .filter(
      (log) =>
        log.address.toLowerCase() === DOLLARS[into].contract &&
        log.topics[0]?.toLowerCase() === TRANSFER &&
        log.topics[2]?.toLowerCase() === to,
    )
    .reduce((sum, log) => sum + BigInt(log.data), 0n);
  return amount > 0n ? { block: Number(result.blockNumber), amount } : null;
}

export async function findPayout(
  tx: string,
  into: Dollar,
  recipient: string,
): Promise<Payout | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return null;
  for (const rpc of RPCS) {
    try {
      const { status, body } = await getJson(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getTransactionReceipt",
          params: [tx],
        }),
      });
      if (status !== 200) continue;
      const payout = payoutIn(body, into, recipient);
      if (payout) return payout;
    } catch {
      // Try the next node.
    }
  }
  return null;
}
