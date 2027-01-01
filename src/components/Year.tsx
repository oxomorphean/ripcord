"use client";

import { useEffect, useState } from "react";
import type { Candle, Past } from "@/lib/backtest";
import { file, type Day } from "@/lib/series";

const WIDTH = 168;
const HEIGHT = 34;
const PAD = 5;

/**
 * A year of prices, a dot where the stop would have sold, and a line for as long as the price then
 * stayed away. Short lines are the sales that a little patience would have saved.
 */
export function Year({ candles, past, label }: { candles: Candle[]; past: Past; label: string }) {
  const span = past.to - past.from || 1;
  const stride = Math.max(1, Math.floor(candles.length / WIDTH));
  const shown = candles.filter((_, i) => i % stride === 0);
  const closes = shown.map((bar) => bar[3]);
  // By ratio, or a year that ends ten times higher would begin as a flat line.
  const low = Math.log(Math.min(...closes));
  const high = Math.log(Math.max(...closes));
  const x = (at: number) => PAD + ((at - past.from) / span) * (WIDTH - 2 * PAD);
  const y = (price: number) =>
    HEIGHT - PAD - ((Math.log(price) - low) / (high - low || 1)) * (HEIGHT - 2 * PAD);
  // A close stop is touched dozens of times, and still has to leave the year visible.
  const many = past.exits.length > 12;
  return (
    <svg className="year" width={WIDTH} height={HEIGHT} role="img" aria-label={label}>
      <path
        d={shown
          .map((bar, i) => `${i ? "L" : "M"}${x(bar[0]).toFixed(1)} ${y(bar[3]).toFixed(1)}`)
          .join("")}
      />
      {past.exits.map(({ firedAt, level, backAfterHours }) => {
        const back = backAfterHours === null ? past.to : firedAt + backAfterHours * 3_600_000;
        return (
          <g key={firedAt}>
            <line
              strokeWidth={many ? 0.8 : 1.6}
              x1={x(firedAt)}
              x2={x(back)}
              y1={y(level)}
              y2={y(level)}
            />
            <circle cx={x(firedAt)} cy={y(level)} r={many ? 1.5 : 2.6} />
          </g>
        );
      })}
    </svg>
  );
}

/** What one day looked like, minute by minute. Without its file the card still has its words. */
export function DayShape({ day }: { day: Day }) {
  const [closes, setCloses] = useState<number[]>([]);
  useEffect(() => {
    let gone = false;
    file(`/days/${day}.json`)
      .then(({ bars }) => !gone && setCloses(bars.map((bar) => bar[2])))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [day]);
  // The lowest and the highest of every few minutes, so that a one-minute flash is not skipped.
  const points: number[] = [];
  for (let i = 0; i < closes.length; i += 10) {
    const some = closes.slice(i, i + 10);
    const [low, high] = [Math.min(...some), Math.max(...some)];
    points.push(...(some.indexOf(low) < some.indexOf(high) ? [low, high] : [high, low]));
  }
  const [low, high] = [Math.min(...points), Math.max(...points)];
  const d = points
    .map((price, i) => {
      const x = (i / (points.length - 1)) * 100;
      const y = 1 + (1 - (price - low) / (high - low || 1)) * 26;
      return `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(1)}`;
    })
    .join("");
  return (
    <svg className="day-shape" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
