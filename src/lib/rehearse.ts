import { arm, finished, step, type WatchState } from "./engine";
import { MOST_PERCENT, ROOM, triggerPrice, type Plan } from "./plan";
import type { Series } from "./series";

/**
 * Runs a plan through one real day, a minute at a time, with the same engine the watcher uses.
 * Prices are Binance's minute closes. The cost and the minutes a sale takes are passed in, taken from
 * a live quote: what counts is the price when the ZEC arrives, not when the level broke.
 */

interface RehearsedExit {
  exit: number;
  /** When and at what price it was sold, some minutes after the level broke. */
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
  /** Sales that NEAR would have undone, because the price ran away while the ZEC was under way. */
  undone: number;
  /** The level of every exit at every minute, null once it has fired. */
  levels: (number | null)[][];
  /** What the position is worth at every minute, per ZEC held at the start. */
  value: number[];
  low: { bar: number; price: number };
  end: { price: number; value: number };
}

/** What the plan was worth more than holding at the end of the day, per ZEC, or null if it never sold. */
export const gained = ({ exits, end }: Rehearsal) => (exits.length ? end.value - end.price : null);

/** A stop at a fixed price means nothing on another day, so it keeps its distance instead. */
export function asDistances(plan: Plan, price: number): Plan {
  return {
    ...plan,
    exits: plan.exits.map((exit) => {
      if (exit.level.unit === "percent") return exit;
      const distance = Math.abs(1 - triggerPrice(exit, price) / price) * 100;
      return {
        ...exit,
        level: {
          unit: "percent" as const,
          value: Math.min(MOST_PERCENT[exit.side], Math.max(0.1, distance)),
        },
      };
    }),
  };
}

export function rehearse(plan: Plan, day: Series, cost: number, minutes = 0): Rehearsal {
  const closes = day.bars.map((bar) => bar[2]);
  const open = closes[0];
  let state: WatchState = arm(plan, open, day.at);
  const exits: RehearsedExit[] = [];
  const levels: (number | null)[][] = [];
  const value: number[] = [];
  const moving: { lands: number; quoted: number; exit: number; level: number; part: number }[] = [];
  const last = closes.length - 1;
  let undone = 0;
  /** Not yet promised to a sale. */
  let free = 1;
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
        const { share } = plan.exits[event.exit];
        const part = share >= 99.99 ? free : Math.min(free, share / 100);
        free -= part;
        const lands = Math.min(last, bar + Math.round((minutes * 60_000) / day.step));
        moving.push({ lands, quoted: price, exit: event.exit, level: event.level, part });
      }
      over = finished(plan, state) || free < 1e-9;
    }
    for (const { lands, quoted, exit, level, part } of moving) {
      if (lands !== bar) continue;
      if (price < quoted * (1 - ROOM[plan.exits[exit].side] / 100)) {
        undone += 1;
        continue;
      }
      kept -= part;
      cash += part * price * (1 - cost / 100);
      exits.push({ exit, bar, price, level, share: part * 100 });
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
    undone,
    levels,
    value,
    low: { bar: low, price: closes[low] },
    end: { price: closes.at(-1) ?? open, value: value.at(-1) ?? open },
  };
}
