import type { rehearse } from "@/lib/rehearse";
import { formatMoney, formatPrice, type Words } from "@/lib/words";
import type { Played } from "./RehearsalChart";

/** How the plan did on a day that really happened. */
export function Verdict({
  run,
  minutes,
  played,
  zec,
  into,
  words,
  onDays,
  onClose,
}: {
  run: NonNullable<ReturnType<typeof rehearse>>;
  /** From the broken level to the sale. */
  minutes: number;
  /** How far the day has played: the answer is not given away before it happens. */
  played: Played;
  zec: number;
  into: string;
  words: Words;
  onDays: () => void;
  onClose: () => void;
}) {
  const first = run.exits[0];
  const after = first ? Math.min(...run.closes.slice(first.bar)) : null;
  const gain = (run.end.value - run.end.price) * zec;
  const under = run.levels.some((row, bar) =>
    row.some((level) => level !== null && run.closes[bar] < level),
  );
  return (
    <>
      <dl className="facts">
        {first && after !== null ? (
          <>
            <div data-later={played === "before" || undefined}>
              <dt>{words.outAt}</dt>
              <dd>
                {formatPrice(first.price)}{" "}
                {words.outAfter(Math.floor(first.bar / 60), first.bar % 60)}
              </dd>
            </div>
            <div data-later={played !== "end" || undefined}>
              <dt>{words.lowest}</dt>
              <dd>{formatPrice(after)}</dd>
            </div>
            <div
              data-later={played !== "end" || undefined}
              data-tone={gain >= 0 ? "gold" : undefined}
            >
              <dt>{words.versusHold}</dt>
              <dd>
                {gain >= 0 ? "+" : "−"}
                {formatMoney(Math.abs(gain))} {into}
              </dd>
            </div>
          </>
        ) : (
          <div data-later={played !== "end" || undefined}>
            <dt>{words.noExit}</dt>
            <dd>
              {run.undone
                ? words.undone
                : under
                  ? words.flash
                  : `${words.dayEnd}: ${formatPrice(run.end.price)}`}
            </dd>
          </div>
        )}
      </dl>
      <div className="go">
        <p className="hint">{words.replay(minutes)}</p>
        <div className="actions">
          <button className="quiet" onClick={onDays}>
            {words.another}
          </button>
          <button className="solid" onClick={onClose}>
            {words.close}
          </button>
        </div>
      </div>
    </>
  );
}
