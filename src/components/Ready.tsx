import type { Candle, Past } from "@/lib/backtest";
import type { Words } from "@/lib/words";
import { Year } from "./Year";

/** Under the chart of a plan that is not armed: what its past says, what a sale costs, what next. */
export function Ready({
  words,
  candles,
  past,
  typing,
  cost,
  hint,
  error,
  can,
  onDays,
  onPractise,
  onArm,
}: {
  words: Words;
  /** The year that `past` was counted in. */
  candles: Candle[];
  past: Past | null;
  /** The page still writes its own example. */
  typing: boolean;
  /** What the route keeps and how long it takes, in words. */
  cost: string;
  /** Why the plan cannot be armed as it stands. */
  hint: React.ReactNode;
  error: string | null;
  can: { rehearse: boolean; practise: boolean; arm: boolean };
  onDays: () => void;
  onPractise: () => void;
  onArm: () => void;
}) {
  return (
    <>
      <dl className="facts">
        {(past || typing) && (
          // Unseen until it is counted, but its place is kept.
          <div className="with-year" data-later={!past || undefined}>
            {past && <Year candles={candles} past={past} label={words.touched} />}
            <div>
              <dt>{words.touched}</dt>
              <dd>
                {words.touchedBody(
                  past?.exits.length ?? 1,
                  past?.returned ?? 1,
                  Math.round(Math.max(0, ...(past?.exits.map((exit) => exit.furtherFall) ?? []))),
                )}
              </dd>
            </div>
          </div>
        )}
        <div>
          <dt>{words.cost}</dt>
          <dd>{cost}</dd>
        </div>
      </dl>
      <div className="go">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          hint && (
            <p className="hint" role="status">
              {hint}
            </p>
          )
        )}
        <div className="actions">
          <button className="quiet" disabled={!can.rehearse} onClick={onDays}>
            {words.rehearse}
          </button>
          <button className="quiet" disabled={!can.practise} onClick={onPractise}>
            {words.practise}
          </button>
          <button className="solid" disabled={!can.arm} onClick={onArm}>
            {words.arm}
          </button>
        </div>
      </div>
    </>
  );
}
