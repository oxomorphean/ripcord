import { FALL, KEEP, RISE, SELL, TOUCH, TRAIL } from "./lexicon";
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

export function findHints(text: Text): Hints {
  const trails = text.find(TRAIL);
  const falls = text.find(FALL);
  const trailing = (word: Word) => trails.some((trail) => overlaps(trail, word));
  return {
    // "bám đỉnh 15%" names no direction, but a stop that follows the top sells on the way down.
    falls: [...falls, ...trails.filter((trail) => !falls.some((word) => overlaps(word, trail)))],
    rises: text.find(RISE).filter((word) => !trailing(word)),
    touches: text.find(TOUCH),
    trails,
    sells: text.find(SELL),
    keeps: text.find(KEEP),
  };
}
