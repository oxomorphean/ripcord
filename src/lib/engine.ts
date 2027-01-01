import { triggerPrice, type Exit, type Plan } from "./plan";

/**
 * Decides when an exit fires. Pure and synchronous: the watcher, the rehearsal and the tests all run
 * this same code, so what a rehearsal shows is what the live watcher does.
 */

export interface Quote {
  source: string;
  price: number;
  /** When the source says the price was made, in ms. */
  at: number;
}

export interface Reading {
  at: number;
  /** The median of the sources that agree, or null when no price can be trusted. */
  price: number | null;
  used: string[];
  /** Why the price is missing, or which sources were left out. */
  dropped: { source: string; why: "stale" | "outlier" }[];
}

interface ReadingRules {
  /** A quote older than this is ignored. */
  maxAgeMs: number;
  /** A quote further than this from the median is ignored, in percent. */
  maxSpread: number;
  /** How many sources have to agree. */
  minSources: number;
  /** One of them has to be this new. Shorter than `holdMs`, or one print could break a level alone. */
  newestMs: number;
}
const READING_RULES: ReadingRules = {
  maxAgeMs: 90_000,
  maxSpread: 2,
  minSources: 2,
  newestMs: 18_000,
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * One exchange printing a wrong price must not sell anybody's ZEC. A price counts only when at least
 * two fresh sources agree on it.
 */
export function combine(quotes: Quote[], now: number, rules = READING_RULES): Reading {
  const dropped: Reading["dropped"] = [];
  const fresh = quotes.filter((quote) => {
    const ok = Number.isFinite(quote.price) && quote.price > 0 && now - quote.at <= rules.maxAgeMs;
    if (!ok) dropped.push({ source: quote.source, why: "stale" });
    return ok;
  });
  // The largest group of sources within the allowed spread of one of them; ties go to the tighter one.
  let best: Quote[] = [];
  let bestWidth = Infinity;
  for (const anchor of fresh) {
    const group = fresh.filter(
      (q) => (Math.abs(q.price - anchor.price) / anchor.price) * 100 <= rules.maxSpread,
    );
    const prices = group.map((q) => q.price);
    const width = Math.max(...prices) - Math.min(...prices);
    if (group.length > best.length || (group.length === best.length && width < bestWidth)) {
      best = group;
      bestWidth = width;
    }
  }
  for (const quote of fresh)
    if (!best.includes(quote)) dropped.push({ source: quote.source, why: "outlier" });
  // Two pairs that disagree with each other prove nothing about which one is right.
  const rivals = fresh.length - best.length;
  const enough =
    best.length >= rules.minSources &&
    best.length > rivals &&
    best.some((quote) => now - quote.at <= rules.newestMs);
  return {
    at: now,
    price: enough ? median(best.map((q) => q.price)) : null,
    used: enough ? best.map((q) => q.source) : [],
    dropped,
  };
}

export interface WatchState {
  reference: number;
  peak: number;
  peakAt: number;
  /** Per exit: when the price first sat past the level without coming back, or null. */
  crossedSince: (number | null)[];
  /** Per exit: when it fired and at what price, or null. */
  fired: ({ at: number; price: number; level: number } | null)[];
  lastPrice: number;
  lastAt: number;
  /** The last stretch with no price at all, when a level could have broken unseen. */
  unwatched?: { from: number; to: number };
}

interface WatchRules {
  /** The price has to stay past the level this long before anything is sold. */
  holdMs: number;
  /** With no trusted price for this long, a crossing starts counting again from zero. */
  gapMs: number;
}
export const WATCH_RULES: WatchRules = { holdMs: 20_000, gapMs: 120_000 };

export function arm(plan: Plan, price: number, at: number): WatchState {
  return {
    reference: price,
    peak: price,
    peakAt: at,
    crossedSince: plan.exits.map(() => null),
    fired: plan.exits.map(() => null),
    lastPrice: price,
    lastAt: at,
  };
}

export function levelNow(exit: Exit, state: WatchState): number {
  return triggerPrice(exit, state.reference, state.peak);
}

interface Fired {
  exit: number;
  price: number;
  level: number;
  at: number;
}

/** Feeds one trusted price in and returns the new state with any exits that fired. */
export function step(
  plan: Plan,
  state: WatchState,
  price: number,
  at: number,
  rules = WATCH_RULES,
): { state: WatchState; fired: Fired[] } {
  // A little back is an answer that came late. A lot is a device whose clock was put right.
  if (at < state.lastAt && state.lastAt - at <= rules.gapMs) return { state, fired: [] };
  const gap = Math.abs(at - state.lastAt) > rules.gapMs;
  const next: WatchState = {
    ...state,
    crossedSince: [...state.crossedSince],
    fired: [...state.fired],
    lastPrice: price,
    lastAt: at,
  };
  if (gap && at > state.lastAt && !finished(plan, state))
    next.unwatched = { from: state.lastAt, to: at };
  const fired: Fired[] = [];
  plan.exits.forEach((exit, index) => {
    if (next.fired[index]) return;
    // The level comes from the peak before this price, so one reading cannot raise and break it.
    const level = levelNow(exit, state);
    const past = exit.side === "fall" ? price <= level : price >= level;
    if (!past) {
      next.crossedSince[index] = null;
      return;
    }
    const since = gap ? at : (next.crossedSince[index] ?? at);
    next.crossedSince[index] = since;
    if (at - since >= rules.holdMs) {
      const event = { at, price, level };
      next.fired[index] = event;
      fired.push({ exit: index, ...event });
    }
  });
  if (price > next.peak) {
    next.peak = price;
    next.peakAt = at;
  }
  return { state: next, fired };
}

/** Under this many ZEC a sale comes near the least that the route takes. */
const SMALL = 0.01;
/**
 * The sale of this plan that the route is likeliest to refuse. It has a limit per sale at both ends, on
 * 1 January 2027 between 0.001 and 0.002 ZEC and between 500 and 1,000 ZEC, and a crash is no time to
 * find out.
 */
export function hardestSale({ amount, exits }: Plan): number {
  const shares = exits.length ? exits.map((exit) => exit.share) : [100];
  const sales = shares.map((share) => Number((((amount ?? 0) * share) / 100).toFixed(8)));
  const least = Math.min(...sales);
  return least < SMALL ? least : Math.max(...sales);
}

/**
 * How much each fired exit sells. Shares are of the ZEC held at arming; the last sale on a side that
 * covers everything takes the remainder, so no dust is left behind by rounding.
 */
export function sellAmount(plan: Plan, exit: number, held: bigint, remaining: bigint): bigint {
  const own = plan.exits[exit];
  const basis = BigInt(Math.round(own.share * 100));
  let amount = (held * basis) / 10_000n;
  const total = plan.exits.filter((x) => x.side === own.side).reduce((sum, x) => sum + x.share, 0);
  if (own.share >= 99.99) amount = remaining;
  else if (total >= 99.9 && amount * 100n >= remaining * 99n) amount = remaining;
  return amount > remaining ? remaining : amount;
}

export function finished(plan: Plan, state: WatchState): boolean {
  const all = (side: Exit["side"]) => {
    const own = plan.exits.map((x, i) => ({ x, i })).filter(({ x }) => x.side === side);
    const sold = own.filter(({ i }) => state.fired[i]).reduce((sum, { x }) => sum + x.share, 0);
    return sold >= 99.9;
  };
  return all("fall") || all("rise") || plan.exits.every((_, i) => state.fired[i]);
}
