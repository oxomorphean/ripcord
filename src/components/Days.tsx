import { useEffect, useMemo, useState } from "react";
import type { Plan } from "@/lib/plan";
import { gained, rehearse } from "@/lib/rehearse";
import { DAYS, file, type Day, type Series } from "@/lib/series";
import { formatGain, type Words } from "@/lib/words";

/** The crashes a plan can be played through, each with what the plan would have made of it. */
export function Days({
  plan,
  cost,
  minutes,
  words,
  onDay,
  onBack,
}: {
  /** With its levels as distances. */
  plan: Plan;
  cost: number;
  minutes: number;
  words: Words;
  onDay: (day: Day) => void;
  onBack: () => void;
}) {
  const play = (series: Series) => {
    const gain = gained(rehearse(plan, series, cost, minutes));
    return gain === null ? null : gain * (plan.amount ?? 1);
  };
  return (
    <div className="days">
      {DAYS.map((day) => (
        <DayCard key={day} day={day} into={plan.into} words={words} play={play} onDay={onDay} />
      ))}
      <button className="quiet" onClick={onBack}>
        {words.back}
      </button>
    </div>
  );
}

/** Without its file the card still has its words. */
function DayCard({
  day,
  into,
  words,
  play,
  onDay,
}: {
  day: Day;
  into: string;
  words: Words;
  /** What the plan made of the day against holding, or null when it did not sell. */
  play: (series: Series) => number | null;
  onDay: (day: Day) => void;
}) {
  const [series, setSeries] = useState<Series | null>(null);
  useEffect(() => {
    let gone = false;
    file(`/days/${day}.json`)
      .then((found) => !gone && setSeries(found))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [day]);
  const gain = series && play(series);
  return (
    <button onClick={() => onDay(day)}>
      <b>{words.dayNames[day][0]}</b>
      <span>{words.dayNames[day][1]}</span>
      <DayShape series={series} />
      <em data-gain={(gain !== null && gain > 0) || undefined}>
        {series && (gain === null ? words.notSold : formatGain(gain, into))}
      </em>
    </button>
  );
}

/** What one day looked like, minute by minute. */
function DayShape({ series }: { series: Series | null }) {
  const closes = useMemo(() => series?.bars.map((bar) => bar[2]) ?? [], [series]);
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
