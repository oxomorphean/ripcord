"use client";

import {
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { Candle } from "@/lib/backtest";
import { placeBeside, placeLabels } from "@/lib/labels";
import type { ChartLevel } from "@/lib/levels";
import { formatMoney, formatPrice, type Words } from "@/lib/words";
import { useSize } from "./useSize";

/** What happened since the plan was armed. */
export interface Trace {
  since: number;
  /** Signed and holding what it needs, so it can act. */
  armed: boolean;
  points: [at: number, price: number][];
}

const draw = (points: [number, number][]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

const percent = (value: number) => {
  const size = Math.abs(value);
  const rounded = Math.abs(size - Math.round(size)) < 0.08 ? Math.round(size) : size.toFixed(1);
  return `${value > 0 ? "+" : "−"}${rounded}%`;
};

/**
 * The last month on the left, the plan on the right. Everything under a stop, or over a target, is
 * where the ZEC has become dollars, so that is the only place with colour. Once a plan is armed the
 * price keeps drawing itself into that space.
 */
export function PlanChart({
  candles,
  price,
  levels,
  trace,
  old,
  worth,
  ends,
  words,
  into,
  outside,
  secret,
  compact,
  locked,
  onMove,
}: {
  candles: Candle[];
  price: number;
  levels: ChartLevel[];
  trace: Trace | null;
  /** The price is from some time ago, so it is not written down as today's. */
  old: boolean;
  /** What selling now would bring, or null when there is nothing to compare. */
  worth: number | null;
  /** Until when the plan watches. */
  ends: number | null;
  words: Words;
  into: string;
  outside: boolean;
  /** Nobody but the owner can know these levels, not even the server. */
  secret: boolean;
  /** Something below needs the room more. */
  compact: boolean;
  locked: boolean;
  onMove: (level: ChartLevel, price: number) => void;
}) {
  const [box, { width, height }] = useSize<HTMLDivElement>();
  const wash = useId();
  const [dragging, setDragging] = useState<number | null>(null);
  const narrow = width < 640;
  const running = trace !== null;
  const nowX = Math.round(width * (running ? (narrow ? 0.24 : 0.4) : narrow ? 0.46 : 0.62));
  const labelSize = narrow ? 56 : 66;
  // A target needs room for its label above the line. Outsiders get the same chart either way.
  const top = !outside && levels.some((level) => level.side === "rise") ? labelSize + 18 : 34;
  const bottom = height - 30;
  // While a plan runs its labels move to the right edge, out of the way of the price.
  const labelRoom = narrow ? 128 : 178;
  const labelX = running ? width - labelRoom + 14 : nowX + (narrow ? 20 : 44);

  // The month is cut to the hours that fit, so the line is never denser than the pixels.
  const past = useMemo(() => {
    const before = trace ? candles.filter((bar) => bar[0] < trace.since) : candles;
    return before.slice(-(narrow ? 24 * 14 : 24 * 30));
  }, [candles, narrow, trace]);
  const { low, high } = useMemo(() => {
    const seen = [...past.map((bar) => bar[3]), ...(trace?.points.map((p) => p[1]) ?? [])];
    let min = Math.min(price, ...seen);
    let max = Math.max(price, ...seen);
    // The public view must not even hint at a level through its scale.
    for (const level of outside ? [] : levels) {
      // A stop far below would squash the past flat, so the scale follows only so far.
      min = Math.min(min, Math.max(level.price, price * 0.45));
      max = Math.max(max, Math.min(level.price, price * 1.9));
    }
    const pad = (max - min) * 0.14 || price * 0.05;
    return { low: min - pad, high: max + pad * 0.7 };
  }, [past, trace, price, levels, outside]);

  const scale = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const y = (value: number) => Math.min(bottom, Math.max(top, scale(value)));

  const start = trace?.points[0]?.[1] ?? price;
  const line = useMemo(() => {
    if (!width || past.length < 2) return "";
    const at = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
    const points = past.map((bar, i): [number, number] => [(i / past.length) * nowX, at(bar[3])]);
    points.push([nowX, at(start)]);
    return draw(points);
  }, [past, width, nowX, low, high, top, bottom, start]);

  const newest = trace?.points.at(-1)?.[0] ?? 0;
  const traceEnd = width - labelRoom;
  const span = trace ? Math.max(75_000, newest - trace.since) : 1;
  const when = (at: number) => nowX + ((at - (trace?.since ?? 0)) / span) * (traceEnd - nowX);
  const live = trace ? trace.points.map(([at, p]): [number, number] => [when(at), y(p)]) : [];
  const [headX, headY] = live.at(-1) ?? [nowX, y(price)];

  // The price stands ahead of its line, where nothing is drawn yet, and above it where the money is.
  const ahead = headX + 74 < labelX;
  // Ahead of it a level or the money already sold may run through the very same height.
  const struck = levels.some((level) =>
    [level.fired?.manual ? null : level.price, level.fired && level.fired.price].some(
      (line) => line && Math.abs(y(line) - headY) < 10,
    ),
  );
  const last = headX > traceEnd - 24;

  // Right after arming, the price is still written where "armed" would stand.
  const crowded = headX < nowX + 80 && headY - (struck && !outside ? 27 : 8) < top;

  const place = (at: number) =>
    ({ transform: `translateY(${at}px)`, "--from": `${y(price)}px` }) as CSSProperties;
  const labels = placeLabels(
    levels.map((level) => y(level.fired?.price ?? level.price)),
    labelSize,
    8,
    height - 24,
    levels.map((level) => level.side === "rise"),
  );
  // The line comes from the left, so what the ZEC is worth now stands to the right of its end.
  const size = narrow ? 42 : 46;
  const beside = running
    ? null
    : placeBeside(
        headY - size / 2,
        size,
        4,
        height - 24,
        outside
          ? []
          : levels.flatMap((level, i) => [
              [labels[i], labels[i] + labelSize] as const,
              [y(level.price) - 3, y(level.price) + 3] as const,
            ]),
      );
  // A trailing stop climbs with the price, drawn as the steps it would take.
  const stairs = (at: number) => {
    const rise = Math.min(46, Math.max(12, (at - y(price)) * 0.4));
    const wide = (width - nowX) / 4;
    return [1, 2, 3].map((n) => `H${nowX + wide * n}V${(-rise * n) / 3}`).join("");
  };

  const fromPointer = (event: PointerEvent<SVGElement>) => {
    const rect = box.current!.getBoundingClientRect();
    const at = Math.min(bottom, Math.max(top, event.clientY - rect.top));
    return low + ((bottom - at) / (bottom - top)) * (high - low);
  };
  const clamp = (level: ChartLevel, value: number) =>
    level.side === "fall"
      ? Math.min(price * 0.99, Math.max(price * 0.06, value))
      : Math.max(price * 1.01, value);
  const nudge = (level: ChartLevel, event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const by = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[event.key];
    if (!by) return;
    event.preventDefault();
    onMove(level, clamp(level, level.price + price * by));
  };

  return (
    <div
      ref={box}
      className="chart"
      data-outside={outside || undefined}
      data-compact={compact || undefined}
      data-dragging={dragging !== null || undefined}
    >
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label="ZEC">
          <defs>
            <linearGradient id={wash} gradientUnits="userSpaceOnUse" x1="0" x2={width}>
              <stop offset="0" stopColor="var(--gold)" stopOpacity="0" />
              <stop offset="0.55" stopColor="var(--gold)" stopOpacity="0.2" />
              <stop offset="1" stopColor="var(--gold)" stopOpacity="0.42" />
            </linearGradient>
          </defs>

          <g className="plan-layer">
            {levels.map((level) => {
              if (level.fired?.back || level.fired?.asking) return null;
              const at = y(level.price);
              const far = level.side === "fall" ? height : -height;
              const from = level.fired?.manual ? when(level.fired.at) : 0;
              const edge = level.trailing && !running ? `H${nowX}${stairs(at)}` : "";
              return (
                <path
                  key={level.index}
                  className="wash mover"
                  style={place(at)}
                  d={`M${from} 0${edge}H${width}V${far}H${from}Z`}
                  fill={`url(#${wash})`}
                  opacity={levels.length > 1 ? 0.62 : 1}
                />
              );
            })}
          </g>

          <path className="price-line" d={line} />
          <line className="now-line" x1={nowX} x2={nowX} y1={top - 14} y2={height} />
          {past.length > 1 && (
            <text className="tick" x={narrow ? 18 : 0} y={height - 9}>
              {words.date(past[0][0])}
            </text>
          )}
          {trace?.armed && !outside && !crowded && (
            <text className="tick" x={nowX + 8} y={top - 4}>
              {words.armed}
            </text>
          )}
          {live.length > 1 && <path className="price-line" d={draw(live)} />}

          <g className="plan-layer">
            {ends !== null && (
              <text className="tick" x={width - (narrow ? 18 : 12)} y={height - 9} textAnchor="end">
                {words.until(ends)}
              </text>
            )}
            {levels.map((level, i) => {
              const at = y(level.price);
              const off = labels[i] - at;
              const soldX = level.fired ? when(level.fired.at) : 0;
              return (
                <g
                  key={level.index}
                  className="level mover"
                  data-fired={level.fired ? true : undefined}
                  style={place(at)}
                >
                  {level.fired?.manual ? null : level.trailing && !running ? (
                    <>
                      <line className="level-line faint" x1={0} x2={nowX} y1={0} y2={0} />
                      <path className="level-line" d={`M${nowX} 0${stairs(at)}H${width}`} />
                    </>
                  ) : (
                    <line className="level-line" x1={0} x2={width} y1={0} y2={0} />
                  )}
                  {level.fired && (
                    <>
                      {!level.fired.back && (
                        <line
                          className="held-line"
                          data-asking={level.fired.asking || undefined}
                          x1={soldX}
                          x2={width}
                          y1={y(level.fired.price) - at}
                          y2={y(level.fired.price) - at}
                        />
                      )}
                      <circle
                        className="sold-dot"
                        cx={soldX}
                        cy={y(level.fired.price) - at}
                        r={6}
                      />
                    </>
                  )}
                  {(off > 4 || off < -labelSize - 4) && !running && (
                    <path
                      className="leader"
                      d={`M${nowX + 12} 0L${labelX - 8} ${off + labelSize / 2}`}
                    />
                  )}
                  <text
                    className="level-text"
                    x={labelX}
                    y={off + (level.dollars === null && off === 0 ? -10 : 22)}
                  >
                    <tspan className="level-distance">
                      {level.fired ? level.fired.name : percent(level.distance)}
                    </tspan>
                    {!(narrow && level.fired) && (
                      <tspan dx="8">{formatPrice(level.fired?.price ?? level.price)}</tspan>
                    )}
                    {!narrow && !running && (level.trailing || (secret && i === 0)) && (
                      <tspan className="level-note" dx="8">
                        {level.trailing ? words.follows : words.onlyYou}
                      </tspan>
                    )}
                  </text>
                  {level.dollars !== null && (
                    <text className="level-money" x={labelX} y={off + (narrow ? 46 : 54)}>
                      {level.fired?.asking && "≈ "}
                      {formatMoney(level.dollars)}
                      {!(narrow && running) && (
                        <tspan className="level-into" dx="6">
                          {into}
                        </tspan>
                      )}
                    </text>
                  )}
                  {narrow && !running && secret && levels.length === 1 && (
                    <text className="level-note" x={labelX} y={off + 66}>
                      {words.onlyYou}
                    </text>
                  )}
                  {!locked && (
                    <g
                      className="handle"
                      role="slider"
                      tabIndex={0}
                      aria-label={
                        (level.side === "fall" ? words.atStop : words.atTarget) +
                        (levels.length > 1 ? ` ${i + 1}` : "")
                      }
                      aria-orientation="vertical"
                      aria-valuemin={Math.round(
                        level.side === "fall" ? price * 0.06 : price * 1.01,
                      )}
                      aria-valuemax={Math.round(level.side === "fall" ? price * 0.99 : price * 5)}
                      aria-valuenow={Math.round(level.price)}
                      aria-valuetext={`${formatPrice(level.price)} (${percent(level.distance)})`}
                      onKeyDown={(event) => nudge(level, event)}
                      onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDragging(level.index);
                      }}
                      onPointerMove={(event) => {
                        if (dragging === level.index)
                          onMove(level, clamp(level, fromPointer(event)));
                      }}
                      onPointerUp={() => setDragging(null)}
                      onPointerCancel={() => setDragging(null)}
                    >
                      <rect x={0} y={-20} width={width} height={40} fill="transparent" />
                      <circle cx={nowX} cy={0} r={11} />
                      <path d={`M${nowX - 3.5} -2.5h7M${nowX - 3.5} 2.5h7`} />
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          <circle className="now-dot" cx={headX} cy={headY} r={5} />
          {old ? null : beside !== null ? (
            <>
              <text className="now-price" x={labelX} y={beside + (outside ? size / 2 + 5 : 16)}>
                {formatPrice(price)}
              </text>
              {worth !== null && (
                <g className="plan-layer">
                  <text className="now-worth" x={labelX} y={beside + size - 7}>
                    {formatMoney(worth)}
                    <tspan className="now-into" dx="5">
                      {into}
                    </tspan>
                  </text>
                </g>
              )}
            </>
          ) : (
            <text
              className="now-price"
              x={headX + (!running ? -12 : ahead ? 12 : last ? 8 : 0)}
              y={headY + (running && ahead && (outside || !struck) ? 5 : -14)}
              textAnchor={running && ahead ? "start" : running && !last ? "middle" : "end"}
            >
              {formatPrice(price)}
            </text>
          )}
        </svg>
      )}
    </div>
  );
}
