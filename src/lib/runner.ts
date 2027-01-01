import { DOLLARS, ZEC, fromAtomic, zecLimit } from "./plan";
import { DeskError, type Desk, type Operation } from "./desk";
import type { GoingBack, PlanRecord, Sale } from "./record";
import { confirmPayouts, leg, proven, settled, soldOut, type Confirm } from "./sale";

/**
 * Turns a fired exit into dollars on BNB Chain. Every step follows the same three rules:
 *
 * 1. The idempotency key and the exact amounts are saved before a request is sent. If the process
 *    dies or the answer is lost, the same request goes out again and cannot run twice.
 * 2. A new key is used only when the money is proven to be still there.
 * 3. When neither can be shown, the plan stops and asks a person to look.
 */

interface RunContext {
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
  /** But never this far under the market, in percent. */
  worst: 25,
  /** With no trusted price for that long the last one says less, and the market may have fallen on. */
  unseen: 50,
  /** About three quarters of an hour. Routes fail most on the days a stop is for. */
  tries: 20,
  /** A sale that found no fair quote for as long is given up too, but only once the plan is over. */
  giveUpMs: 45 * 60_000,
  /** For a refusal that the signed rules or the request itself cause. Waiting changes nothing. */
  hopelessTries: 3,
  followMs: 4_000,
  /** A sale that is due within this time goes before any payout. */
  soonMs: 5_000,
  /** Atomic ZEC. Sending less than this home costs more than it brings. */
  dust: 100_000n,
};

const HOPELESS =
  /^(agent_grant_required|policy_transaction_limit_exceeded|policy_\w+_denied|validation_\w+)$/;
/** The signed rules count actions per hour. Nothing was recorded, so the same request goes again. */
const LATER = new Set(["policy_action_limit_exceeded", "policy_limit_exceeded"]);
const hopeless = (tries: number, code: string) =>
  HOPELESS.test(code) && tries >= RUN_RULES.hopelessTries;
/** Only a sale is ever given up, since its ZEC still goes home. Money on its way out keeps trying. */
const spent = (tries: number, code: string) => hopeless(tries, code) || tries >= RUN_RULES.tries;

/** Somebody may still pay the deposit address of this plan, and that ZEC has to go home too. */
const awaited = ({ agent }: PlanRecord) =>
  Boolean(agent?.depositId && agent.expecting && !agent.depositClosed);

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
    if (LATER.has(error.code)) return { wait: 180_000 };
    return error.retryable ? { wait: error.retryAfterMs } : { refused: error.code };
  }
}

const backoff = (tries: number) => Math.min(180_000, 2_000 * 2 ** tries);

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
    .reduce(
      (sum, x) => sum + BigInt(x.amount),
      BigInt(record.remaining) + BigInt(sale.amount) + BigInt(record.agent?.extra ?? "0"),
    );
}

/** A request for this sale may be out there, so nothing else may move money until it is settled. */
const started = ({ stage, swap, pay }: Sale) =>
  stage === "selling" ||
  stage === "paying" ||
  (stage === "sell" && swap.key !== null) ||
  (stage === "pay" && pay.key !== null);

/**
 * Which sale to work on. One at a time: the wallet refuses a second money operation while one is
 * running, and a balance only proves something when a single step can have changed it. When a crash
 * breaks two levels at once, all the ZEC is sold before any dollars are paid out, because dollars can
 * wait and ZEC cannot.
 */
function upNext(sales: Sale[], now: number): Sale | undefined {
  const open = sales.filter((sale) => !settled(sale));
  const ready = open.filter((sale) => sale.nextAt <= now);
  // One that asks for a better quote in a moment keeps its place: a payout would block it for longer.
  const soon = open.find((sale) => sale.stage === "sell" && sale.nextAt - now <= RUN_RULES.soonMs);
  return (
    open.find(started) ?? ready.find((sale) => sale.stage === "sell") ?? soon ?? ready[0] ?? open[0]
  );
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
  /** While the plan runs a stop never stops trying. After that its ZEC has to go home some time. */
  const over = record.back && (record.back.why !== "finished" || now >= record.expiresAt);
  const noQuote = (ms: number, code: string) =>
    over && now - sale.firedAt > RUN_RULES.giveUpMs ? review(code) : later(ms, code);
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
    if ((part === "swap" ? spent : hopeless)(legNow.tries, code)) return review(code);
    legNow.key = null;
    legNow.id = null;
    sale.stage = part === "swap" ? "sell" : "pay";
    later(backoff(legNow.tries), code);
  };

  if (sale.stage === "sell") {
    if (!sale.swap.key) {
      const quoted = await read(() => desk.quote(amount, into, record.watch.lastPrice));
      const patient = now - sale.firedAt < RUN_RULES.patienceMs;
      if (quoted === null || quoted <= 0n) return noQuote(patient ? 3_000 : 8_000, "no_quote");
      const blind = now - record.watch.lastAt > RUN_RULES.patienceMs;
      const { thin, worst, unseen } = RUN_RULES;
      const fair =
        Number(fromAtomic(amount, ZEC.decimals)) *
        record.watch.lastPrice *
        (1 - (patient ? thin : blind ? unseen : worst) / 100);
      if (Number(fromAtomic(quoted, DOLLARS[into].decimals)) < fair)
        return noQuote(5_000, "thin_market");
      sale.swap.minOut = ((quoted * BigInt(100 - RUN_RULES.slippage)) / 100n).toString();
      sale.swap.key = `rip-swap-${crypto.randomUUID()}`;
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
    sale.pay.key ??= `rip-pay-${crypto.randomUUID()}`;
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
      back.tx = operation.tx ?? null;
      back.code = null;
      record.remaining = "0";
      back.sent = (BigInt(back.sent ?? "0") + BigInt(back.amount ?? "0")).toString();
      if (!record.agent) {
        back.stage = "landed";
        return;
      }
      // One more look: there may be more than fits in one payment.
      back.leg = leg();
      back.amount = null;
      back.stage = "send";
      back.nextAt = now + 5_000;
    } else if (operation.status === "failed") {
      const held = operation.neverRan ? null : await read(() => desk.balance("ZEC"));
      if (!operation.neverRan && held === null) return later(5_000);
      // After a first payment home the balance can lag behind. The next look will show it.
      if (held !== null && held < BigInt(back.amount ?? "0") && !back.sent) {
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
    if (hopeless(back.leg.tries, code)) {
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
      if (held === 0n && awaited(record)) return later(30_000, "late_deposit");
      if (held === 0n || (back.sent && held <= RUN_RULES.dust)) {
        back.stage = "landed";
        back.amount = back.sent ?? "0";
        record.remaining = "0";
        return;
      }
      const most = record.agent ? zecLimit(record.plan) : held;
      back.amount = (held < most ? held : most).toString();
      back.leg.key = `rip-back-${crypto.randomUUID()}`;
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

/** One pass over everything a plan has in flight. */
export async function advance(record: PlanRecord, context: RunContext): Promise<void> {
  const { now } = context;
  const moving = upNext(record.sales, now);
  if (moving && moving.nextAt <= now) await advanceSale(record, moving, context);
  await confirmPayouts(record, now, context.confirm);
  // A payout that waits for its route does not hold up the ZEC. A sale does: it still needs its part.
  const free = record.sales.every(
    (sale) => settled(sale) || (sale.stage === "pay" && !sale.pay.key && sale.nextAt > now),
  );
  if (record.back && free && record.back.nextAt <= now)
    await advanceBack(record, record.back, context);

  const closed = () => record.sales.every((sale) => proven(sale, now, context.confirm));
  const ended = () => (record.sales.some(({ stage }) => stage === "review") ? "review" : "done");
  if (record.life === "watching" && soldOut(record)) {
    if (BigInt(record.remaining) > 0n) sendBack(record, "finished", now);
    else if (closed()) {
      // A sale that was given up, or a deposit larger than the plan, leaves ZEC behind.
      const left = record.agent ? await read(() => context.desk.balance("ZEC")) : 0n;
      if (awaited(record) || (left !== null && left > RUN_RULES.dust))
        sendBack(record, "finished", now);
      else if (left !== null) record.life = ended();
    }
  }
  if (record.life === "watching" && now >= record.expiresAt) sendBack(record, "expired", now);
  // A stuck sale is no reason to keep the ZEC that was never part of it.
  if (record.life === "returning" && record.back && closed()) {
    if (record.back.stage === "review") record.life = "review";
    else if (record.back.stage === "landed") record.life = ended();
  }
}
