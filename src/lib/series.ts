import type { Candle } from "./backtest";

/** Price bars as they are stored and sent: evenly spaced, so only the start and the step are kept. */
export interface Series {
  source: string;
  at: number;
  step: number;
  /** High, low, close. */
  bars: [number, number, number][];
}

/** One of the files with prices that come with the page. */
export async function file<T = Series>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return (await response.json()) as T;
}

export function toCandles(series: Series): Candle[] {
  return series.bars.map(([high, low, close], i) => [
    series.at + i * series.step,
    high,
    low,
    close,
  ]);
}

/** Puts the fresh hours on top of the stored year. */
export function merge(stored: Candle[], fresh: Candle[]): Candle[] {
  if (!fresh.length) return stored;
  return [...stored.filter((bar) => bar[0] < fresh[0][0]), ...fresh];
}

export const DAYS = ["2026-06-05", "2026-12-04", "2026-08-22", "2026-02-05"] as const;
export type Day = (typeof DAYS)[number];
