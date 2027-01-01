"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { gained, type Rehearsal } from "@/lib/rehearse";
import { formatGain, formatMoney, formatPrice, type Words } from "@/lib/words";
import { useSize } from "./useSize";

const PLAY_MS = 8_000;

export type Played = "before" | "out" | "end";

/**
 * One real day played back. After the exit the position stops following the price and runs flat:
 * the space between the two lines is what the plan saved that day, or what it gave up.
 */
export function RehearsalChart({
  run,
  zec,
  at,
  step,
  name,
  into,
  words,
  onPart,
}: {
  run: Rehearsal;
  zec: number;
  at: number;
  step: number;
  /** Which day it is. */
  name: string;
  into: string;
  words: Words;
  onPart: (part: Played) => void;
}) {
  const [box, { width, height }] = useSize<HTMLDivElement>();
  const between = useId();
  const total = run.closes.length;
  const [bar, setBar] = useState(0);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let began = 0;
    const tick = (now: number) => {
      began ||= now;
      const part = still ? 1 : Math.min(1, (now - began) / PLAY_MS);
      setBar(Math.round(part * (total - 1)));
      if (part < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [total, run]);

  const part: Played =
    bar === total - 1 ? "end" : run.exits.some((exit) => exit.bar <= bar) ? "out" : "before";
  useEffect(() => onPart(part), [part, onPart]);

  const narrow = width < 640;
  const top = 30;
  const bottom = height - 34;
  const right = narrow ? 84 : 128;
  const plot = Math.max(1, width - right);
  const { low, high } = useMemo(() => {
    const lowest = Math.min(...run.closes);
    const highest = Math.max(...run.closes, ...run.value);
    const range = highest - lowest;
    // A level the day came nowhere near would press the day itself flat.
    const near = run.levels
      .flat()
      .filter((level) => level !== null && level > lowest - range && level < highest + range);
    const min = Math.min(lowest, ...(near as number[]));
    const max = Math.max(highest, ...(near as number[]));
    const pad = (max - min) * 0.1;
    return { low: min - pad, high: max + pad };
  }, [run]);
  const x = (i: number) => (i / (total - 1)) * plot;
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);

  const first = run.exits.find((exit) => exit.bar <= bar);
  /** Every few minutes by their lowest and highest price, so that a one-minute flash is not skipped. */
  const path = (values: number[], from: number, to: number) => {
    const stride = Math.max(1, Math.floor(total / plot));
    const drawn = new Set([from]);
    for (let i = from; i <= to; i += stride) {
      const few = values.slice(i, Math.min(i + stride, to + 1));
      const ends = [few.indexOf(Math.min(...few)), few.indexOf(Math.max(...few))];
      ends.sort((a, b) => a - b).forEach((end) => drawn.add(i + end));
    }
    const points = [...drawn.add(to)].map((i) => `${x(i).toFixed(1)} ${y(values[i]).toFixed(1)}`);
    return `M${points.join("L")}`;
  };
  const priceLine = path(run.closes, 0, bar);
  const heldLine = first ? path(run.value, first.bar, bar) : "";
  const fill =
    first && bar > first.bar
      ? `${heldLine}L${x(bar).toFixed(1)} ${y(run.closes[bar]).toFixed(1)}` +
        path(run.closes, first.bar, bar)
          .slice(1)
          .split("L")
          .reverse()
          .map((point) => `L${point}`)
          .join("") +
        "Z"
      : "";
  const clock = (i: number) =>
    new Date(at + i * step).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
  const valueNow = run.value[bar];
  const priceNow = run.closes[bar];
  const gain = gained(run);
  const [held, fell] = [y(valueNow), y(priceNow)];

  return (
    <div
      ref={box}
      className="chart rehearsal"
      data-bar={bar}
      data-done={bar === total - 1 || undefined}
    >
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={words.rehearse}>
          <defs>
            <linearGradient id={between} x1="0" x2="1">
              <stop offset="0" stopColor="var(--gold)" stopOpacity="0.16" />
              <stop offset="1" stopColor="var(--gold)" stopOpacity="0.5" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75].map((part) => (
            <text key={part} className="tick" x={part * plot || (narrow ? 18 : 0)} y={height - 10}>
              {part ? clock(part * total) : name}
            </text>
          ))}
          {fill && <path className="between" d={fill} fill={`url(#${between})`} />}
          {run.levels[bar].map((level, i) =>
            level === null ? null : (
              <line key={i} className="level-line" x1={0} x2={plot} y1={y(level)} y2={y(level)} />
            ),
          )}
          <path className="price-line" d={priceLine} />
          {heldLine && <path className="held-line" d={heldLine} />}
          {run.exits
            .filter((exit) => exit.bar <= bar)
            .map((exit) => (
              <g key={exit.exit} className="out-mark">
                <circle cx={x(exit.bar)} cy={y(exit.price)} r={5} />
                <text
                  x={x(exit.bar) + (x(exit.bar) < 70 ? 10 : -10)}
                  y={y(exit.price) + (exit.price < exit.level * 1.001 ? 20 : -12)}
                  textAnchor={x(exit.bar) < 70 ? "start" : "end"}
                >
                  {formatPrice(exit.price)}
                </text>
              </g>
            ))}
          <circle className="now-dot" cx={x(bar)} cy={y(priceNow)} r={4.5} />
          <text
            className="end-label"
            x={x(bar) + 12}
            y={y(priceNow) + (first && valueNow >= priceNow ? 18 : -8)}
          >
            {formatPrice(priceNow)}
          </text>
          {first && (
            <text
              className="end-money"
              x={x(bar) + 12}
              y={y(valueNow) + (valueNow >= priceNow ? -6 : 24)}
            >
              {formatMoney(valueNow * zec)}
              {!narrow && (
                <tspan className="level-into" dx="5">
                  {into}
                </tspan>
              )}
            </text>
          )}
          {!narrow && part === "end" && gain !== null && gain > 0 && fell - held > 40 && (
            <text className="gap-gain" x={x(bar) - 14} y={held + 26} textAnchor="end">
              {formatGain(gain * zec, into)}
            </text>
          )}
        </svg>
      )}
    </div>
  );
}
