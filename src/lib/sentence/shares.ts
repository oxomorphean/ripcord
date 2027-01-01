import { MOST_EXITS, type Exit } from "../plan";
import type { Amounts } from "./amounts";
import type { Hints } from "./hints";
import type { Point } from "./levels";
import { PARTS, REST } from "./lexicon";
import { cents } from "./numbers";
import { overlaps, type Place, type Text, type Word } from "./text";

/** How much is sold, in percent of all the ZEC. */
export interface Share extends Place {
  value: number | "rest";
  /** Said of what stays, as in "keep half". */
  held: boolean;
}
/** An exit, and the words it came from. */
export interface Draft extends Point, Exit {
  said?: Place;
  trail?: Place;
}

/** "a quarter each at 950, 900, 850" is a quarter at every one of them. */
const EACH_BEFORE = /\b(?:each(?: time)?|every time|moi (?:lan|muc|nac|gia)(?: ban)?)\s*$/;
const EACH_AFTER = /^\s*(?:each|apiece|every time|moi (?:lan|muc|nac|gia))\b/;

/** "2/3", "2 phần 3". */
const FRACTION = /(?<![\w.,$/])(\d)\s?(?:\/|phan)\s?(\d{1,2})(?![\w/]|[.,]\d)/g;

const isHeld = (place: Place, { keeps }: Hints) =>
  keeps.some((keep) => keep.end <= place.start && place.start - keep.end <= 3);

/** "half", "the rest". "Keep half" sells the other half. */
export function findShares(text: Text, hints: Hints): Share[] {
  const shares: Share[] = [];
  const add = (words: Word[], value: number | "rest") => {
    for (const { start, end } of words) {
      const place = { start, end };
      if (!text.free(place) || shares.some((other) => overlaps(other, place))) continue;
      const held = value !== "rest" && isHeld(place, hints);
      shares.push({ ...place, value: held ? 100 - value : value, held });
    }
  };
  add(text.find(REST), "rest");
  for (const [words, percent] of PARTS) add(text.find(words), percent);
  for (const match of text.folded.matchAll(FRACTION)) {
    const part = Number(match[1]) / Number(match[2]);
    const word = { start: match.index, end: match.index + match[0].length, text: match[0] };
    if (part > 0 && part < 1) add([word], cents(part * 100));
  }
  return shares;
}

/** Pieces of the amount, as percent of it. */
export function shareOut({ whole, pieces }: Amounts, hints: Hints): Share[] {
  if (!whole) return [];
  return pieces
    .filter((piece) => piece.value <= whole.value)
    .map(({ start, end, value }) => {
      const held = isHeld({ start, end }, hints);
      const percent = Math.round((value / whole.value) * 10_000) / 100;
      return { start, end, value: held ? 100 - percent : percent, held };
    });
}

/** Gives every level its share of the ZEC. */
export function toExits(text: Text, points: Point[], said: Share[], trails: Word[]): Draft[] {
  const shares = [...said];
  // "keep 40%, sell the rest at 900": the rest is what is not kept.
  const stays = shares.findIndex((share) => share.held);
  const rest = shares.find((share) => share.value === "rest");
  if (stays >= 0 && rest) rest.value = shares.splice(stays, 1)[0].value;

  const given = new Map<Point, { value: number | "rest"; said?: Place }>();
  for (const { value, start, end } of shares) {
    // A share belongs to the level in its own clause, or to the nearest one after it.
    const open = points.filter((point) => !given.has(point));
    const target =
      open.find((point) => text.clauseOf(point.start) === text.clauseOf(start)) ??
      open.find((point) => point.start > start) ??
      open.findLast((point) => point.end <= start);
    if (!target) continue;
    given.set(target, { value, said: { start, end } });
    const each = EACH_AFTER.test(text.after(end)) || EACH_BEFORE.test(text.before(start));
    if (each && value !== "rest")
      for (const point of points) if (!given.has(point)) given.set(point, { value });
  }

  const drafts = points.map((point): Draft => {
    const own = points.filter((other) => other.side === point.side);
    const numbers = own
      .map((other) => given.get(other)?.value)
      .filter((x) => typeof x === "number");
    const mine = given.get(point);
    // Several levels with no shares split evenly; whatever was not said for takes what is left.
    const left = 100 - numbers.reduce((sum, value) => sum + value, 0);
    const even = Math.max(0, Math.round((left / (own.length - numbers.length)) * 100) / 100);
    const share = typeof mine?.value === "number" ? mine.value : even;
    return { ...point, share, trailing: false, said: mine?.said };
  });

  // One more than a plan may have, so that the page can say so instead of leaving one out.
  const kept = drafts.filter((draft) => draft.share > 0).slice(0, MOST_EXITS + 1);
  for (const trail of trails) {
    const near = kept
      .filter((draft) => draft.side === "fall" && draft.level.unit === "percent")
      .sort((a, b) => Math.abs(a.start - trail.start) - Math.abs(b.start - trail.start))[0];
    if (near && !near.trailing) Object.assign(near, { trailing: true, trail });
  }
  const left = { fall: 100, rise: 100 };
  for (const draft of kept) {
    draft.share = Math.min(draft.share, left[draft.side]);
    left[draft.side] = Math.round((left[draft.side] - draft.share) * 100) / 100;
  }
  return kept.filter((draft) => draft.share > 0);
}
