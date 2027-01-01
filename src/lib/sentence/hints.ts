import { BEYOND_A_FALL, FALL, HOW_FAR, MOVES, KEEP, RISE, SELL, TOUCH, TRAIL } from "./lexicon";
import { NUMBER } from "./numbers";
import { overlaps, type Text, type Word } from "./text";

/** The words that say what a figure means. */
export interface Hints {
  falls: Word[];
  rises: Word[];
  touches: Word[];
  trails: Word[];
  sells: Word[];
  keeps: Word[];
}

/** What may stand between "sell" and how much. */
export const ABOUT_HOW_MUCH =
  /^\s*(?:lai\s*)?(?:only|just|at least|at most|up to|no more than|about|around|chi|khoang|toi da|it nhat)?\s*$/;

const PERCENT_NEXT = new RegExp(
  String.raw`^\s*(?:(?:to|toi|den|hon|qua)\s+)*${NUMBER}\s*(?:%|per ?cent\b|pct\b|phan tram\b)`,
);

export function findHints(text: Text): Hints {
  const trails = text.find(TRAIL);
  const down = text.find(FALL);
  const ways = [...down, ...text.find(RISE)];
  const moved = down.filter((word) => MOVES.test(word.text));
  const behind = (word: Word, others: Word[]) =>
    others.some(
      (w) =>
        w.end <= word.start &&
        /^\s*(?:(?:by|is|are|go|goes|la)\s+)?$/.test(text.between(w.end, word.start)),
    );
  const leads = (word: Word) =>
    !(HOW_FAR.test(word.text) && PERCENT_NEXT.test(text.after(word.end)) && behind(word, ways)) &&
    !(BEYOND_A_FALL.test(word.text) && behind(word, moved));
  const falls = down.filter(leads);
  const trailing = (word: Word) => trails.some((trail) => overlaps(trail, word));
  return {
    // "bám đỉnh 15%" names no direction, but a stop that follows the top sells on the way down.
    falls: [...falls, ...trails.filter((trail) => !falls.some((word) => overlaps(word, trail)))],
    rises: text.find(RISE).filter((word) => leads(word) && !trailing(word)),
    touches: text.find(TOUCH),
    trails,
    sells: text.find(SELL),
    keeps: text.find(KEEP),
  };
}
