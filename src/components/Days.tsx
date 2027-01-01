import { useEffect, useState } from "react";
import { DAYS, file, type Day } from "@/lib/series";
import type { Words } from "@/lib/words";

/** The crashes a plan can be played through. */
export function Days({
  words,
  onDay,
  onBack,
}: {
  words: Words;
  onDay: (day: Day) => void;
  onBack: () => void;
}) {
  return (
    <div className="days">
      {DAYS.map((day) => (
        <button key={day} onClick={() => onDay(day)}>
          <b>{words.dayNames[day][0]}</b>
          <span>{words.dayNames[day][1]}</span>
          <DayShape day={day} />
        </button>
      ))}
      <button className="quiet" onClick={onBack}>
        {words.back}
      </button>
    </div>
  );
}

/** What one day looked like, minute by minute. Without its file the card still has its words. */
function DayShape({ day }: { day: Day }) {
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
