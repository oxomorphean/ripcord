import { checkZcash } from "./address";
import { DOLLARS, ROOM, ZEC, fromAtomic, type Dollar } from "./plan";
import type { Offer, PlanRecord, Sale } from "./record";
import { Refusal } from "./refusal";
import type { SignedQuote } from "./signed";
import {
  OFFER_FRESH_MS,
  confirmPayouts,
  current,
  due,
  proven,
  settled,
  soldOut,
  type Confirm,
} from "./sale";

/**
 * Plans whose ZEC never leaves the owner's wallet. The page only watches: when an exit fires it asks,
 * and the owner pays a one-time address that turns the ZEC into dollars at their own address. No step
 * here can move money, so nothing here has to be repeated or undone.
 */

const POLL_MS = 8_000;
/** A payment that nobody saw is asked for again, this long after the route should have been through. */
const UNSEEN_MS = 45 * 60_000;
/**
 * One that the wallet gave an id for is on its way until Zcash drops it, which takes 40 blocks. They
 * come at random: 50 minutes is only their average, and asked too early the owner would pay twice.
 */
const DROPPED_MS = 2 * 3_600_000;
/** A failed swap may still turn into a refund, so it is watched for a while before giving up. */
const FAILED_MS = 3_600_000;
/** A level can break minutes before the plan runs out, and its owner still has to get here. */
const ANSWER_MS = 86_400_000;
/** What the wallet needs to send ZEC that came back: one fee to shield it and one to pay, twice over. */
const SPARE = 60_000n;
/** NEAR's own fee for sending it back stands in the signed quote. This is for one without. */
const RETURN_FEE = 50_000n;
/** Smaller amounts are cut to four decimals, so that they can be typed by hand. */
const CUT = 10_000n;
/** An offer under this part of the market price is worse than a short wait. */
export const THIN = 0.92;

/** Where the dollars go, and where ZEC goes if the swap fails. */
export interface Pair {
  to: string;
  home: string;
}
export interface FirmOffer {
  address: string;
  /** Atomic dollars. */
  amountOut: string;
  minOut: string;
  seconds: number;
  /** The quote with NEAR's signature, already checked. */
  proof: SignedQuote;
}
export interface SwapStatus {
  /** `known`: it heard of a payment, perhaps only from us, and has not seen it arrive. */
  state: "unpaid" | "known" | "moving" | "short" | "done" | "refunded" | "failed";
  amountOut: string | null;
  tx: string | null;
}
/** What a wallet plan needs from the outside world. */
export interface Swaps {
  /** `room` is how far under the quote the swap may still land, in percent. */
  firm(amount: bigint, into: Dollar, pair: Pair, room: number): Promise<FirmOffer>;
  status(address: string): Promise<SwapStatus>;
  submit(address: string, tx: string): Promise<void>;
}

interface HoldContext {
  swaps: Swaps;
  now: number;
  confirm?: Confirm;
}

/**
 * Any address handed out may have been paid, also one the page had already replaced, and an owner who
 * says "sent" late says it under the wrong one. Only the wallet's own word or 1Click's settles it.
 */
function watched({ paid, offers }: Sale, now: number): Offer[] {
  if (paid?.tx || paid?.seen) return offers.filter((offer) => offer.address === paid.address);
  const older = offers.slice(0, -3);
  // The older ones take turns, so that a long wait does not turn into a flood of questions.
  const turn = older.length ? [older[Math.floor(now / POLL_MS) % older.length]] : [];
  return [...offers.slice(-3), ...turn];
}

function resize(sale: Sale, amount: bigint) {
  sale.spared = (BigInt(sale.spared ?? 0) + BigInt(sale.amount) - amount).toString();
  sale.amount = amount.toString();
}

async function follow(sale: Sale, { now, swaps }: HoldContext): Promise<void> {
  sale.nextAt = now + POLL_MS;
  let answered = true;
  // All at once: the price is not looked at while this waits.
  const answers = await Promise.all(
    watched(sale, now).map(async (offer) => ({
      offer,
      seen: await swaps.status(offer.address).catch(() => null),
    })),
  );
  for (const { offer, seen } of answers) {
    if (!seen) answered = false;
    if (!seen || seen.state === "unpaid") continue;
    // Only the echo of what this page told it: a payment may still expire without a block.
    if (seen.state === "known" && offer.told) continue;
    if (sale.paid?.address !== offer.address)
      sale.paid = { address: offer.address, at: sale.paid?.at ?? now, tx: null };
    if (offer.amount) resize(sale, BigInt(offer.amount));
    sale.paid.seen = true;
    sale.stage = "paying";
    sale.code = seen.state === "short" ? "incomplete_deposit" : null;
    if (seen.state === "refunded") {
      sale.stage = "review";
      sale.code = "refunded";
      sale.returned = (sale.returned ?? 0) + 1;
    } else if (seen.state === "failed") {
      sale.code = "swap_failed";
      if (now - (sale.paid.failedAt ??= now) > FAILED_MS) sale.stage = "review";
    } else if (seen.state === "done" && seen.amountOut) {
      sale.received = seen.amountOut;
      // The payout hash can trail the status by a moment.
      if (!seen.tx && now - (sale.paid.doneAt ??= now) < 120_000) return;
      sale.tx = seen.tx;
      sale.landedAt = now;
      sale.stage = "landed";
    }
    return;
  }
  const { paid } = sale;
  if (!paid || paid.seen || !answered) return;
  const route = sale.offers.find((offer) => offer.address === paid.address)?.seconds ?? 0;
  if (now - paid.at <= route * 1000 + (paid.tx ? DROPPED_MS : UNSEEN_MS)) return;
  sale.paid = null;
  sale.stage = "ask";
  sale.againAt = now;
  sale.code = paid.tx ? "payment_lost" : "payment_not_seen";
}

export async function advanceHold(record: PlanRecord, context: HoldContext): Promise<void> {
  const { now } = context;
  for (const sale of record.sales)
    if (!settled(sale) && sale.offers.length && due(sale, now)) await follow(sale, context);
  await confirmPayouts(record, now, context.confirm);
  if (record.life !== "watching") return;
  const over = now >= record.expiresAt;
  if (over) dropAsked(record, (sale) => now - (sale.againAt ?? sale.firedAt) > ANSWER_MS);
  if ((over || soldOut(record)) && record.sales.every((sale) => proven(sale, now, context.confirm)))
    record.life = record.sales.some((sale) => sale.stage === "review") ? "review" : "done";
}

/** Lets go of questions nobody answered. A one-time address keeps working, so it is kept in sight. */
function dropAsked(record: PlanRecord, which: (sale: Sale) => boolean = () => true) {
  const open = record.sales.filter((sale) => sale.stage === "ask" && which(sale));
  const last = open.findLast((sale) => sale.offers.length)?.offers.at(-1);
  if (last) record.stray = last.address;
  record.sales = record.sales.filter((sale) => !open.includes(sale));
}

const asked = (record: PlanRecord) => {
  const sale = record.sales.find((x) => x.stage === "ask");
  if (!record.wallet || !sale) throw new Refusal("nothing_to_pay", 409);
  return sale;
};

/** Gets a one-time address for the sale that waits for its owner, or keeps the one still good. */
export async function takeOffer(
  record: PlanRecord,
  price: number | null,
  { swaps, now }: HoldContext,
): Promise<void> {
  const sale = asked(record);
  const last = current(sale);
  if (last && Math.abs(now - last.at) < OFFER_FRESH_MS) return;
  const { into, address } = record.plan;
  const pair = { to: address ?? "", home: record.returnTo ?? "" };
  const room = sale.manual ? ROOM.fall : ROOM[record.plan.exits[sale.exit].side];
  const firm = await swaps.firm(BigInt(sale.amount), into, pair, room);
  if ((await checkZcash(firm.address)) !== "transparent") throw new Refusal("bad_offer", 502);
  const dollars = Number(fromAtomic(firm.amountOut, DOLLARS[into].decimals));
  const worth = Number(fromAtomic(sale.amount, ZEC.decimals)) * (price ?? record.watch.lastPrice);
  if (dollars < worth * THIN) throw new Refusal("thin_market", 503);
  sale.offers.push({
    address: firm.address,
    at: now,
    amount: sale.amount,
    out: firm.amountOut,
    minOut: firm.minOut,
    seconds: firm.seconds,
    proof: firm.proof,
  });
  // Only for addresses that may have been paid of late: a night of quotes would fill the browser.
  for (const old of sale.offers.slice(0, -3)) delete old.proof;
  sale.code = null;
}

/**
 * Notes that a wallet window is open, so that a page that reloads does not open a second one. Two
 * windows may show the same plan: only the first may open the wallet by itself.
 */
export function noteWallet(record: PlanRecord, open: boolean, byItself: boolean) {
  const sale = asked(record);
  if (open && byItself && sale.walletAsked) throw new Refusal("wallet_open", 409);
  sale.walletOpen = open;
  if (open) sale.walletAsked = true;
}

/** The owner paid one of the addresses this sale was given. */
export function markPaid(record: PlanRecord, address: string, tx: string | null, now: number) {
  const sale = asked(record);
  const offer = sale.offers.find((x) => x.address === address);
  if (!offer) throw new Refusal("nothing_to_pay", 409);
  if (offer.amount) resize(sale, BigInt(offer.amount));
  if (tx) offer.told = true;
  sale.paid = { address, at: now, tx };
  sale.stage = "paying";
  sale.code = null;
  sale.nextAt = 0;
}

/** The owner said "sent" by mistake. Waiting it out could cost them the price. */
export function markUnpaid(record: PlanRecord, address: string) {
  // Two sales can be under way at once, so the address says which one is meant.
  const sale = record.sales.find((x) => x.stage === "paying" && x.paid?.address === address);
  if (!record.wallet || !sale?.paid || sale.paid.tx || sale.paid.seen)
    throw new Refusal("payment_seen", 409);
  sale.paid = null;
  sale.stage = "ask";
  sale.code = null;
}

/** The wallet cannot send the whole sale. Better to sell what it can than to stand there. */
export function sellLess(record: PlanRecord, amount: bigint) {
  const sale = asked(record);
  const most = amount - (amount % CUT);
  if (most <= 0n || most >= BigInt(sale.amount)) throw new Refusal("nothing_to_sell", 409);
  resize(sale, most);
  sale.code = null;
}

/**
 * NEAR sent the ZEC back, so its owner still holds it and may sell it at today's price. A little less
 * of it: NEAR kept a fee, and the wallet needs one too. Asked for the old amount it would refuse.
 */
export function sellAgain(record: PlanRecord, now: number) {
  const sale = record.sales.find((x) => x.stage === "review" && x.code === "refunded");
  // A plan that ran out with levels still open would start watching them again.
  const shut = now >= record.expiresAt && record.remaining !== "0";
  if (!record.wallet || !sale || shut) throw new Refusal("nothing_to_sell", 409);
  const quote = sale.offers.find((offer) => offer.address === sale.paid?.address)?.proof?.quote;
  const fee = /^\d{1,9}$/.test(String(quote?.refundFee))
    ? BigInt(String(quote?.refundFee))
    : RETURN_FEE;
  const left = BigInt(sale.amount) - fee - SPARE;
  if (left >= CUT) resize(sale, left - (left % CUT));
  // Its old address has told all it will ever tell.
  Object.assign(sale, { stage: "ask", code: null, paid: null, offers: [] });
  Object.assign(sale, { walletOpen: false, walletAsked: false });
  sale.nextAt = now;
  sale.againAt = now;
  record.life = "watching";
  // Only when no level is left that would live longer too.
  if (record.remaining === "0") record.expiresAt = Math.max(record.expiresAt, now + 86_400_000);
}

/** Nothing was ever taken, so stopping only ends the watch. Payments under way still pay out. */
export function stopHold(record: PlanRecord, now: number) {
  dropAsked(record);
  if (record.sales.every(settled)) record.life = "done";
  else record.expiresAt = Math.min(record.expiresAt, now);
}
