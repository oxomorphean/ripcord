import { randomUUID } from "node:crypto";
import { finished, sellAmount, step } from "../engine";
import { DOLLARS, ZEC, fromAtomic } from "../plan";
import { DeskError, type Desk, type Operation } from "./desk";
import type { GoingBack, Leg, PlanRecord, Sale } from "./record";

/**
 * Turns a fired exit into dollars on BNB Chain. Every step follows the same three rules:
 *
 * 1. The idempotency key and the exact amounts are saved before a request is sent. If the process
 *    dies or the answer is lost, the same request goes out again and cannot run twice.
 * 2. A new key is used only when the money is proven to be still there.
 * 3. When neither can be shown, the plan stops and asks a person to look.
 */

export type Confirm = (tx: string, record: PlanRecord) => Promise<{ block: number } | null>;

export interface RunContext {
  desk: Desk;
  now: number;
  /** Persists the record. Called before every request that could move money. */
  save(): void;
  confirm?: Confirm;
}

export const RUN_RULES = {
  /** Least the swap may return, relative to the quote taken just before it. */
  slippage: 3,
  /** A quote this far under the market is waited out, in percent. */
  thin: 3,
  /** For at most this long: a stop that never sells protects nobody. */
  patienceMs: 120_000,
  tries: 6,
  followMs: 4_000,
};

const leg = (): Leg => ({ key: null, id: null, tries: 0 });
export const settled = (sale: Sale) => sale.stage === "landed" || sale.stage === "review";

/** Feeds a trusted price to the plan and opens a sale for every exit that fired. */
export function watch(record: PlanRecord, price: number, now: number): boolean {
  if (record.life !== "watching") return false;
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
  if (record.life !== "watching" || amount <= 0n) return false;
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

/** Starts sending unsold ZEC home. Sales already under way finish on their own. */
export function sendBack(record: PlanRecord, why: GoingBack["why"], now: number) {
  if (record.back || (record.life !== "watching" && record.life !== "funding")) return;
  record.back = { why, amount: null, leg: leg(), stage: "send", tx: null, nextAt: now, code: null };
  record.life = "returning";
}

type Outcome = { operation: Operation } | { wait: number } | { refused: string };

async function attempt(send: () => Promise<Operation>): Promise<Outcome> {
  try {
    return { operation: await send() };
  } catch (error) {
    if (!(error instanceof DeskError)) return { wait: 5_000 };
    return error.retryable ? { wait: error.retryAfterMs } : { refused: error.code };
  }
}

const backoff = (tries: number) => Math.min(60_000, 2_000 * 2 ** tries);

async function read<T>(ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask();
  } catch {
    return null;
  }
}

/**
 * What the balance must hold if a failed step really took nothing: this sale's money, everything not
 * yet committed, and whatever other sales still have in the same token.
 */
function untouched(record: PlanRecord, sale: Sale, part: "swap" | "pay"): bigint {
  const others = record.sales.filter((x) => x !== sale && x.stage !== "landed");
  if (part === "pay")
    return others.reduce((sum, x) => sum + BigInt(x.received ?? "0"), BigInt(sale.received ?? "0"));
  return others
    .filter((x) => x.received === null)
    .reduce((sum, x) => sum + BigInt(x.amount), BigInt(record.remaining) + BigInt(sale.amount));
}

async function advanceSale(record: PlanRecord, sale: Sale, context: RunContext): Promise<void> {
  const { desk, now, save } = context;
  const amount = BigInt(sale.amount);
  const { into, address } = record.plan;
  const later = (ms: number, code: string | null = sale.code) => {
    sale.nextAt = now + ms;
    sale.code = code;
  };
  const review = (code: string) => {
    sale.stage = "review";
    sale.code = code;
  };
  /** After a failure: go again under a new key if the money is still there, otherwise stop. */
  const again = async (part: "swap" | "pay", code: string, neverRan: boolean) => {
    const legNow = sale[part];
    let intact = neverRan;
    if (!intact) {
      const held = await read(() => desk.balance(part === "swap" ? "ZEC" : into));
      if (held === null) return later(5_000, code);
      intact = held >= untouched(record, sale, part);
    }
    if (!intact) return review(code);
    legNow.tries += 1;
    if (legNow.tries >= RUN_RULES.tries) return review(code);
    legNow.key = null;
    legNow.id = null;
    sale.stage = part === "swap" ? "sell" : "pay";
    later(backoff(legNow.tries), code);
  };

  if (sale.stage === "sell") {
    if (!sale.swap.key) {
      const quoted = await read(() => desk.quote(amount, into, record.watch.lastPrice));
      const patient = now - sale.firedAt < RUN_RULES.patienceMs;
      if (quoted === null || quoted <= 0n) return later(patient ? 3_000 : 8_000, "no_quote");
      const fair =
        Number(fromAtomic(amount, ZEC.decimals)) *
        record.watch.lastPrice *
        (1 - RUN_RULES.thin / 100);
      if (patient && Number(fromAtomic(quoted, DOLLARS[into].decimals)) < fair)
        return later(5_000, "thin_market");
      sale.swap.minOut = ((quoted * BigInt(100 - RUN_RULES.slippage)) / 100n).toString();
      sale.swap.key = `rip-swap-${randomUUID()}`;
      save();
    }
    const key = sale.swap.key;
    const minOut = BigInt(sale.swap.minOut ?? "0");
    const outcome = await attempt(() => desk.swap({ key, amount, into, minOut }));
    if ("wait" in outcome) return later(outcome.wait, "waiting_for_desk");
    if ("refused" in outcome) return again("swap", outcome.refused, false);
    sale.swap.id = outcome.operation.id;
    sale.stage = "selling";
    sale.code = null;
    save();
    return absorbSwap(outcome.operation);
  }

  if (sale.stage === "selling") {
    const id = sale.swap.id ?? "";
    const operation = await read(() => desk.follow(id));
    return operation ? absorbSwap(operation) : later(RUN_RULES.followMs);
  }

  if (sale.stage === "pay") {
    // A practice plan may leave the address out: nothing is sent anywhere.
    const recipient = address?.toLowerCase() ?? (record.practice ? "practice" : null);
    if (!recipient || !sale.received) return review("no_recipient");
    sale.pay.key ??= `rip-pay-${randomUUID()}`;
    save();
    const key = sale.pay.key;
    const owed = BigInt(sale.received);
    const outcome = await attempt(() => desk.pay({ key, asset: into, amount: owed, recipient }));
    if ("wait" in outcome) return later(outcome.wait, "waiting_for_desk");
    if ("refused" in outcome) return again("pay", outcome.refused, false);
    sale.pay.id = outcome.operation.id;
    sale.stage = "paying";
    sale.code = null;
    save();
    return absorbPay(outcome.operation);
  }

  if (sale.stage === "paying") {
    const id = sale.pay.id ?? "";
    const operation = await read(() => desk.follow(id));
    return operation ? absorbPay(operation) : later(RUN_RULES.followMs);
  }

  async function absorbSwap(operation: Operation): Promise<void> {
    if (operation.status === "done") {
      if (!operation.amountOut || operation.amountOut <= 0n) return review("no_amount_out");
      sale.received = operation.amountOut.toString();
      sale.stage = "pay";
      return later(0, null);
    }
    if (operation.status === "failed")
      return again("swap", operation.code ?? "swap_failed", operation.neverRan === true);
    if (operation.status === "review") return review(operation.code ?? "provider_review");
    later(RUN_RULES.followMs, operation.status === "unknown" ? "unproven" : null);
  }

  async function absorbPay(operation: Operation): Promise<void> {
    if (operation.status === "done") {
      sale.tx = operation.tx ?? null;
      sale.landedAt = now;
      sale.stage = "landed";
      sale.code = null;
      return;
    }
    if (operation.status === "failed")
      return again("pay", operation.code ?? "payout_failed", operation.neverRan === true);
    if (operation.status === "review") return review(operation.code ?? "provider_review");
    later(RUN_RULES.followMs, operation.status === "unknown" ? "unproven" : null);
  }
}

async function advanceBack(
  record: PlanRecord,
  back: GoingBack,
  context: RunContext,
): Promise<void> {
  const { desk, now, save } = context;
  const later = (ms: number, code: string | null = back.code) => {
    back.nextAt = now + ms;
    back.code = code;
  };
  const absorb = async (operation: Operation) => {
    if (operation.status === "done") {
      back.stage = "landed";
      back.tx = operation.tx ?? null;
      back.code = null;
      record.remaining = "0";
    } else if (operation.status === "failed") {
      const held = operation.neverRan ? null : await read(() => desk.balance("ZEC"));
      if (!operation.neverRan && held === null) return later(5_000);
      if (held !== null && held < BigInt(back.amount ?? "0")) {
        back.stage = "review";
        back.code = operation.code ?? "return_failed";
        return;
      }
      again(operation.code ?? "return_failed");
    } else if (operation.status === "review") {
      back.stage = "review";
      back.code = operation.code ?? "provider_review";
    } else later(RUN_RULES.followMs, operation.status === "unknown" ? "unproven" : null);
  };
  const again = (code: string) => {
    back.leg.tries += 1;
    if (back.leg.tries >= RUN_RULES.tries) {
      back.stage = "review";
      back.code = code;
      return;
    }
    back.leg.key = null;
    back.leg.id = null;
    back.amount = null;
    back.stage = "send";
    later(backoff(back.leg.tries), code);
  };

  if (back.stage === "send") {
    if (!back.leg.key) {
      const held = await read(() => desk.balance("ZEC"));
      if (held === null) return later(5_000, "waiting_for_desk");
      // Stopped before the ZEC came in: it may still be on its way, and has to go home too.
      const mayArrive = record.held === "0" && record.agent && !record.agent.depositClosed;
      if (held === 0n && mayArrive) return later(30_000, "late_deposit");
      if (held === 0n) {
        back.stage = "landed";
        back.amount = "0";
        record.remaining = "0";
        return;
      }
      back.amount = held.toString();
      back.leg.key = `rip-back-${randomUUID()}`;
      save();
    }
    const key = back.leg.key;
    const recipient = record.returnTo ?? "practice";
    const amount = BigInt(back.amount ?? "0");
    const outcome = await attempt(() => desk.pay({ key, asset: "ZEC", amount, recipient }));
    if ("wait" in outcome) return later(outcome.wait, "waiting_for_desk");
    if ("refused" in outcome) return again(outcome.refused);
    back.leg.id = outcome.operation.id;
    back.stage = "sending";
    save();
    return absorb(outcome.operation);
  }
  if (back.stage === "sending") {
    const operation = await read(() => desk.follow(back.leg.id ?? ""));
    return operation ? absorb(operation) : later(RUN_RULES.followMs);
  }
}

/** A payout may take a moment to show on the chain, so a plan stays open a little to prove it. */
export const proven = (sale: Sale, now: number, confirm?: Confirm) =>
  settled(sale) &&
  !(confirm && sale.tx && sale.block === null && now - (sale.landedAt ?? 0) < 180_000);

/** Reads each payout back from BNB Chain itself. */
export async function confirmPayouts(record: PlanRecord, now: number, confirm?: Confirm) {
  if (!confirm) return;
  for (const sale of record.sales) {
    if (sale.stage !== "landed" || sale.block !== null || !sale.tx || sale.nextAt > now) continue;
    const seen = await read(() => confirm(sale.tx!, record));
    if (seen) sale.block = seen.block;
    else sale.nextAt = now + 15_000;
  }
}

/** One pass over everything a plan has in flight. */
export async function advance(record: PlanRecord, context: RunContext): Promise<void> {
  const { now } = context;
  // One at a time: the wallet refuses a second money operation while one is running, and a balance
  // only proves something when a single step can have changed it.
  const moving = record.sales.find((sale) => !settled(sale));
  if (moving && moving.nextAt <= now) await advanceSale(record, moving, context);
  await confirmPayouts(record, now, context.confirm);
  if (record.back && !moving && record.back.nextAt <= now)
    await advanceBack(record, record.back, context);

  if (record.life === "watching" && finished(record.plan, record.watch)) {
    if (BigInt(record.remaining) > 0n) sendBack(record, "finished", now);
    else if (record.sales.every((sale) => proven(sale, now, context.confirm)))
      record.life = record.sales.some((sale) => sale.stage === "review") ? "review" : "done";
  }
  if (record.life === "watching" && now >= record.expiresAt) sendBack(record, "expired", now);
  const closed = record.sales.every((sale) => proven(sale, now, context.confirm));
  if (record.life === "returning" && record.back && closed) {
    const stuck = record.back.stage === "review" || record.sales.some((s) => s.stage === "review");
    if (stuck) record.life = "review";
    else if (record.back.stage === "landed") record.life = "done";
  }
}
