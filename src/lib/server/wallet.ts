import { finished } from "../engine";
import type { OneClick } from "./oneclick";
import type { PlanRecord, Sale } from "./record";
import { confirmPayouts, proven, settled, type Confirm } from "./runner";

/**
 * Plans whose ZEC never leaves the owner's wallet. The watcher only watches: when an exit fires it
 * asks, and the owner pays a one-time address that turns the ZEC into dollars at their own address.
 * No step here can move money, so nothing here has to be repeated or undone.
 */

const POLL_MS = 8_000;
/** A payment announced without a transaction id, and never seen, is asked for again. */
const UNSEEN_MS = 45 * 60_000;

export interface WalletContext {
  oneclick: Pick<OneClick, "status">;
  now: number;
  confirm?: Confirm;
}

async function follow(record: PlanRecord, sale: Sale, context: WalletContext): Promise<void> {
  const { now, oneclick } = context;
  sale.nextAt = now + POLL_MS;
  // Any address handed out may have been paid, also one the page had already replaced.
  const watched = sale.paid
    ? sale.offers.filter((offer) => offer.address === sale.paid!.address)
    : sale.offers.slice(-3);
  for (const offer of watched) {
    const seen = await oneclick.status(offer.address).catch(() => null);
    if (!seen) continue;
    if (seen.state === "unpaid") {
      if (sale.paid && !sale.paid.tx && now - sale.paid.at > UNSEEN_MS) {
        sale.paid = null;
        sale.stage = "ask";
        sale.code = "payment_not_seen";
      }
      continue;
    }
    sale.paid ??= { address: offer.address, at: now, tx: null };
    sale.stage = "paying";
    sale.code = seen.state === "short" ? "incomplete_deposit" : null;
    if (seen.state === "refunded" || seen.state === "failed") {
      sale.stage = "review";
      sale.code = seen.state === "refunded" ? "refunded" : "swap_failed";
    } else if (seen.state === "done" && seen.amountOut) {
      sale.received = seen.amountOut.toString();
      // The payout hash can trail the status by a moment.
      if (!seen.tx && !sale.code && now - (sale.paid.doneAt ??= now) < 120_000) return;
      sale.tx = seen.tx;
      sale.landedAt = now;
      sale.stage = "landed";
    }
    return;
  }
}

export async function advanceWallet(record: PlanRecord, context: WalletContext): Promise<void> {
  const { now } = context;
  for (const sale of record.sales)
    if (!settled(sale) && sale.offers.length && sale.nextAt <= now)
      await follow(record, sale, context);
  await confirmPayouts(record, now, context.confirm);
  if (record.life !== "watching") return;
  const over = now >= record.expiresAt;
  // An unanswered question ends with the plan; a payment under way does not.
  if (over) record.sales = record.sales.filter((sale) => sale.stage !== "ask");
  if (
    (over || finished(record.plan, record.watch)) &&
    record.sales.every((sale) => proven(sale, now, context.confirm))
  )
    record.life = record.sales.some((sale) => sale.stage === "review") ? "review" : "done";
}
