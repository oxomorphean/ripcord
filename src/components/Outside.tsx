import type { Traces } from "@/lib/view";
import { formatMoney, formatZec, type Words } from "@/lib/words";

// Always the same: the bars must not give away how long the real words are.
const BARS = [3.2, 5.4, 2.6, 4.4, 6.2, 3];

/** The sentence, for everyone else. */
export function Redacted() {
  return (
    <div className="redacted" aria-hidden="true">
      {BARS.map((width, i) => (
        <i key={i} style={{ width: `${width}em` }} />
      ))}
    </div>
  );
}

/** What the chains and the servers know of the plan. */
export function Outside({
  words,
  seen,
  into,
  sealed,
  kept,
  sold,
  practised,
  told,
}: {
  words: Words;
  seen: Traces;
  into: string;
  sealed: boolean;
  /** The plan is only in this browser, so not even the server can read it. */
  kept: boolean;
  sold: boolean;
  /** Only a practice plan has sold, and nothing of that is on any chain. */
  practised: boolean;
  /** This server was asked for a one-time address, so it knows of the sale. */
  told: boolean;
}) {
  const zec = seen.zec ? formatZec(seen.zec) : "…";
  const dollars = seen.dollars === null ? into : `${formatMoney(seen.dollars)} ${into}`;
  return (
    <div className="outside">
      <h2>
        {sold
          ? words.outsideTitle
          : practised
            ? words.outsidePractised
            : kept
              ? words.outsideBefore
              : words.outsideFunded}
      </h2>
      <dl>
        {words.outsideRows(seen, zec, dollars, sealed).map(([where, what, how], i) => (
          <div key={where} data-nowhere={i === 2 || undefined}>
            <dt>{where}</dt>
            <dd>
              {what ? <b>{what}</b> : i === 2 && <i aria-hidden="true" />} {how}
            </dd>
          </div>
        ))}
      </dl>
      <p>{words.outsideNote(sealed, kept, told)}</p>
    </div>
  );
}
