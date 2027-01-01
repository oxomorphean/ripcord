import { arm, finished, levelNow, sellAmount, step } from "./engine";
import { DOLLARS, ZEC, fromAtomic, zecToAtomic, type Dollar, type Plan } from "./plan";
import type { Leg, Offer, PlanRecord, Sale } from "./record";
import type { PlanView } from "./view";

/**
 * A plan's own bookkeeping: arming it, opening sales and showing it. It runs in the watcher on the
 * server and, for plans whose ZEC stays in the wallet, in the owner's browser.
 */

const DAY = 86_400_000;
/** An unpaid offer is reused this long, so a second click cannot make a second address. */
export const OFFER_FRESH_MS = 4 * 60_000;

export function newRecord(
  id: string,
  plan: Plan,
  price: number,
  kind: "practice" | "wallet" | "agent",
  now: number,
): PlanRecord {
  const practice = kind === "practice";
  const held = zecToAtomic(plan.amount ?? 0).toString();
  return {
    v: 1,
    id,
    practice,
    wallet: kind === "wallet",
    life: kind === "agent" ? "signing" : "watching",
    plan,
    returnTo: null,
    createdAt: now,
    expiresAt: now + plan.days * DAY,
    watch: arm(plan, price, now),
    held,
    remaining: held,
    sales: [],
    back: null,
    agent: null,
    book: practice ? { zec: BigInt(held), dollars: 0n, operations: {} } : null,
  };
}

export const leg = (): Leg => ({ key: null, id: null, tries: 0 });
/** Whether to ask again. A device whose clock was put back must not wait for the old time. */
export const due = ({ nextAt }: Sale, now: number) => nextAt <= now || nextAt - now > 60_000;
/** The latest offer, as long as it was made for what the sale is now. */
export const current = ({ offers, amount }: Sale): Offer | undefined => {
  const last = offers.at(-1);
  return last && (last.amount ?? amount) === amount ? last : undefined;
};
export const settled = (sale: Sale) => sale.stage === "landed" || sale.stage === "review";

/** Nothing is left to watch for. Half sold on the way up and half on the way down is all of it too. */
export const soldOut = ({ plan, watch: state, sales, remaining }: PlanRecord) =>
  finished(plan, state) || (sales.length > 0 && remaining === "0");

/** Feeds a trusted price to the plan and opens a sale for every exit that fired. */
export function watch(record: PlanRecord, price: number, now: number): boolean {
  if (record.life !== "watching" && record.life !== "returning") return false;
  if (record.life === "returning" || now >= record.expiresAt) {
    // Over, and nothing new is sold. What is still under way is measured against today's price.
    const crossedSince = record.watch.crossedSince.map(() => null);
    record.watch = { ...record.watch, crossedSince, lastPrice: price, lastAt: now };
    return false;
  }
  const { state, fired } = step(record.plan, record.watch, price, now);
  record.watch = state;
  for (const event of fired) {
    const remaining = BigInt(record.remaining);
    const amount = sellAmount(record.plan, event.exit, BigInt(record.held), remaining);
    if (amount <= 0n) continue;
    record.remaining = (remaining - amount).toString();
    record.sales.push(openSale(record, event.exit, event.price, event.level, amount, now));
  }
  return fired.length > 0;
}

function openSale(
  record: PlanRecord,
  exit: number,
  price: number,
  level: number,
  amount: bigint,
  now: number,
  manual = false,
): Sale {
  return {
    exit,
    firedAt: now,
    price,
    level,
    amount: amount.toString(),
    manual,
    stage: record.wallet ? "ask" : "sell",
    swap: { ...leg(), minOut: null },
    received: null,
    pay: leg(),
    tx: null,
    block: null,
    landedAt: null,
    nextAt: now,
    code: null,
    offers: [],
    paid: null,
  };
}

/** The owner pulls the cord: everything left is sold now, whatever the price. */
export function sellNow(record: PlanRecord, price: number, now: number): boolean {
  const amount = BigInt(record.remaining);
  if (record.life !== "watching" || now >= record.expiresAt || amount <= 0n) return false;
  const exit = Math.max(0, record.watch.fired.indexOf(null));
  record.watch = {
    ...record.watch,
    lastPrice: price,
    lastAt: Math.max(now, record.watch.lastAt),
    fired: record.watch.fired.map((fired) => fired ?? { at: now, price, level: price }),
  };
  record.remaining = "0";
  record.sales.push(openSale(record, exit, price, price, amount, now, true));
  return true;
}

export type Confirm = (
  tx: string,
  record: PlanRecord,
) => Promise<{ block: number; amount: bigint } | null>;

/** A payout may take a moment to show on the chain, so a plan stays open a little to prove it. */
export const proven = (sale: Sale, now: number, confirm?: Confirm) =>
  settled(sale) &&
  !(confirm && sale.tx && sale.block === null && now - (sale.landedAt ?? 0) < 180_000);

/** Reads each payout back from BNB Chain itself. */
export async function confirmPayouts(record: PlanRecord, now: number, confirm?: Confirm) {
  if (!confirm) return;
  for (const sale of record.sales) {
    if (sale.stage !== "landed" || sale.block !== null || !sale.tx || !due(sale, now)) continue;
    const seen = await confirm(sale.tx, record).catch(() => null);
    if (!seen) {
      sale.nextAt = now + 15_000;
      continue;
    }
    sale.block = seen.block;
    // What the chain shows beats what NEAR reported, unless one transaction paid several sales.
    if (record.sales.filter((other) => other.tx === sale.tx).length === 1)
      sale.received = seen.amount.toString();
  }
}

/** What the page shows of a plan. Never the grant, keys or provider ids. */
export function viewOf(record: PlanRecord): PlanView {
  const zec = (atomic: string) => fromAtomic(atomic, ZEC.decimals);
  const { watch: state, plan } = record;
  return {
    id: record.id,
    practice: record.practice,
    wallet: record.wallet,
    life: record.life,
    plan,
    returnTo: record.returnTo,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    reference: state.reference,
    peak: state.peak,
    levels: plan.exits.map((exit) => levelNow(exit, state)),
    price: state.lastPrice,
    priceAt: state.lastAt,
    zec: zec(record.held),
    left: zec(record.remaining),
    sales: record.sales.map((sale) => ({
      exit: sale.exit,
      firedAt: sale.firedAt,
      price: sale.price,
      level: sale.level,
      zec: zec(sale.amount),
      manual: sale.manual,
      stage: sale.stage,
      dollars: sale.received ? fromAtomic(sale.received, DOLLARS[plan.into].decimals) : null,
      expected: expected(sale, plan.into),
      tx: sale.tx,
      block: sale.block,
      landedAt: sale.landedAt,
      code: sale.code,
      way: wayOf(sale),
      unseen:
        sale.stage === "paying" && sale.paid && !sale.paid.tx && !sale.paid.seen
          ? sale.paid.address
          : null,
      walletOpen: sale.walletOpen ?? false,
      walletAsked: sale.walletAsked ?? false,
      returned: sale.returned ?? 0,
      proof:
        sale.code === "swap_failed"
          ? (sale.offers.find((offer) => offer.address === sale.paid?.address)?.proof ?? null)
          : null,
      offer: offerView(sale, plan.into),
    })),
    back: record.back
      ? {
          why: record.back.why,
          stage: record.back.stage,
          zec: record.back.amount ? zec(record.back.amount) : null,
          tx: record.back.tx,
        }
      : null,
    deposit:
      record.agent?.depositAddress && record.agent.expecting
        ? {
            address: record.agent.depositAddress,
            least: record.agent.minDeposit ? zec(record.agent.minDeposit) : null,
          }
        : null,
    code:
      // The page lets go of a plan that only waits for a late deposit, whatever else went wrong.
      (record.life === "returning" && record.back?.code === "late_deposit"
        ? record.back.code
        : null) ??
      record.agent?.code ??
      record.sales.find((sale) => sale.stage === "review")?.code ??
      record.back?.code ??
      null,
    stray: record.stray ?? null,
    drill: Boolean(record.drill),
    unwatched: state.unwatched ?? null,
    crossedAt: state.crossedSince.reduce<number | null>(
      (first, at, i) =>
        at === null || state.fired[i] ? first : first === null ? at : Math.min(first, at),
      null,
    ),
  };
}

function wayOf({ stage, paid, offers }: Sale) {
  const offer = stage !== "review" && paid && offers.find((x) => x.address === paid.address);
  return offer ? { at: paid.at, seconds: offer.seconds } : null;
}

/** What the address that was paid promised, or else the one on screen. */
function expected(sale: Sale, into: Dollar): string | null {
  const paid = sale.offers.find((offer) => offer.address === sale.paid?.address);
  const offer = paid ?? current(sale);
  return offer ? fromAtomic(offer.out, DOLLARS[into].decimals) : null;
}

function offerView(sale: Sale, into: Dollar) {
  const { decimals } = DOLLARS[into];
  const offer = current(sale);
  if (sale.stage !== "ask" || !offer) return null;
  return {
    address: offer.address,
    dollars: fromAtomic(offer.out, decimals),
    least: fromAtomic(offer.minOut, decimals),
    until: offer.at + OFFER_FRESH_MS,
    seconds: offer.seconds,
  };
}
