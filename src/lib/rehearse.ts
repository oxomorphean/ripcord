import { arm, finished, step, type WatchState } from "./engine";
import { triggerPrice, type Plan } from "./plan";
import type { Series } from "./series";

/**
 * Runs a plan through one real day, a minute at a time, with the same engine the watcher uses.
 * Prices are Binance's minute closes. The cost is the one passed in, taken from a live quote.
 */

export interface RehearsedExit {
  exit: number;
  bar: number;
  price: number;
  level: number;
  /** Share of all the ZEC sold here, in percent. */
  share: number;
}

export interface Rehearsal {
  open: number;
  closes: number[];
  exits: RehearsedExit[];
  /** The level of every exit at every minute, null once it has fired. */
  levels: (number | null)[][];
  /** What the position is worth at every minute, per ZEC held at the start. */
  value: number[];
  low: { bar: number; price: number };
  end: { price: number; value: number };
}

/** A stop at a fixed price means nothing on another day, so it keeps its distance instead. */
export function asDistances(plan: Plan, price: number): Plan {
  return {
    ...plan,
    exits: plan.exits.map((exit) => {
      if (exit.level.unit === "percent") return exit;
      const distance = Math.abs(1 - triggerPrice(exit, price) / price) * 100;
      return {
        ...exit,
        level: { unit: "percent" as const, value: Math.min(95, Math.max(0.1, distance)) },
      };
    }),
  };
}

export function rehearse(plan: Plan, day: Series, cost: number): Rehearsal {
  const closes = day.bars.map((bar) => bar[2]);
  const open = closes[0];
  let state: WatchState = arm(plan, open, day.at);
  const exits: RehearsedExit[] = [];
  const levels: (number | null)[][] = [];
  const value: number[] = [];
  let kept = 1;
  let cash = 0;
  let over = plan.exits.length === 0;
  closes.forEach((price, bar) => {
    levels.push(
      plan.exits.map((exit, i) =>
        over || state.fired[i] ? null : triggerPrice(exit, state.reference, state.peak),
      ),
    );
    if (!over) {
      const next = step(plan, state, price, day.at + bar * day.step);
      state = next.state;
      for (const event of next.fired) {
        const part = Math.min(kept, plan.exits[event.exit].share / 100);
        const sold = plan.exits[event.exit].share >= 99.99 ? kept : part;
        kept -= sold;
        cash += sold * price * (1 - cost / 100);
        exits.push({ exit: event.exit, bar, price, level: event.level, share: sold * 100 });
      }
      over = finished(plan, state);
    }
    value.push(kept * price + cash);
  });
  let low = 0;
  closes.forEach((price, bar) => {
    if (price < closes[low]) low = bar;
  });
  return {
    open,
    closes,
    exits,
    levels,
    value,
    low: { bar: low, price: closes[low] },
    end: { price: closes.at(-1) ?? open, value: value.at(-1) ?? open },
  };
}
