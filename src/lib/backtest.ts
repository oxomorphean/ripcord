import { triggerPrice, type Plan } from "./plan";

/** One candle: open time in ms, high, low, close. */
export type Candle = [at: number, high: number, low: number, close: number];

export interface PastExit {
  armedAt: number;
  firedAt: number;
  level: number;
  exit: number;
  /** Hours until the price was back above the level it was sold at, or null inside the window. */
  backAfterHours: number | null;
  /** The lowest price in the window after the sale, as a percent below the level. */
  furtherFall: number;
}

export interface Past {
  from: number;
  to: number;
  exits: PastExit[];
  /** Falls that were followed by the price returning above the level within the window. */
  returned: number;
}

const HOUR = 3_600_000;

/**
 * What the first stop in this plan would have done over the past year: arm, wait, sell, wait a day,
 * arm again. It shows the uncomfortable half of a stop too, the times the price came straight back.
 */
export function replayYear(plan: Plan, candles: Candle[], windowHours = 30 * 24): Past | null {
  const index = plan.exits.findIndex((x) => x.side === "fall" && x.level.unit === "percent");
  const first = candles[0];
  const last = candles.at(-1);
  if (index < 0 || !first || !last || candles.length < 48) return null;
  const exit = plan.exits[index];
  const exits: PastExit[] = [];
  let i = 0;
  while (i < candles.length - 1) {
    const armedAt = candles[i][0];
    const reference = candles[i][3];
    let peak = reference;
    let j = i + 1;
    let level = triggerPrice(exit, reference, peak);
    while (j < candles.length && candles[j][2] > level) {
      peak = Math.max(peak, candles[j][1]);
      level = triggerPrice(exit, reference, peak);
      j += 1;
    }
    if (j >= candles.length) break;
    const firedAt = candles[j][0];
    let backAfterHours: number | null = null;
    let lowest = candles[j][2];
    for (
      let k = j + 1;
      k < candles.length && candles[k][0] - firedAt <= windowHours * HOUR;
      k += 1
    ) {
      lowest = Math.min(lowest, candles[k][2]);
      if (backAfterHours === null && candles[k][3] > level)
        backAfterHours = Math.round((candles[k][0] - firedAt) / HOUR);
    }
    exits.push({
      armedAt,
      firedAt,
      level,
      exit: index,
      backAfterHours,
      furtherFall: Math.max(0, (1 - lowest / level) * 100),
    });
    while (j < candles.length && candles[j][0] < firedAt + 24 * HOUR) j += 1;
    i = j;
  }
  return {
    from: first[0],
    to: last[0],
    exits,
    returned: exits.filter((x) => x.backAfterHours !== null).length,
  };
}
