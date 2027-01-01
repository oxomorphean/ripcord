import { ABOUT_HOW_MUCH, type Hints } from "./hints";
import { NUMBER, readNumber } from "./numbers";
import { overlaps, type Place, type Text } from "./text";
import type { Point } from "./levels";

export interface Part extends Place {
  value: number;
}
export interface Amounts {
  /** All the ZEC the plan is about. */
  whole: Part | null;
  /** What is sold of it, or kept. */
  pieces: Part[];
}

// "1/2 ZEC" is half a coin. Reading only the 2 would sell four times too much.
const ZEC = new RegExp(
  String.raw`(?<![\w.,$/])(?:(\d+)\s+(?=\d+\s?/))?(${NUMBER})(?:\s?/\s?(\d{1,3}))?\s*(?:zec|zcash)\b`,
  "g",
);
/** What stands before the whole in "5 of my 12 ZEC". */
const OF_IT = new RegExp(
  String.raw`(?<![\w.,$/])(${NUMBER})\s*(?:(?:zec|zcash)\s+)?(?:out of|of|trong|tren)\s+(?:(?:my|the|tong|so)\s+)*$`,
);
/** "sell 3 at 900 and 7 at 800", "at 900 sell 3". */
const BARE = new RegExp(
  String.raw`(?<![\w.,$/%-])(${NUMBER})(?=\s+(?:at|if|when|once|o|khi|neu|tai)\b|(\s*(?:$|[,.;](?:\s|$)|\s(?:and|then|va|roi)\b)))`,
  "g",
);

/** Wallets write "4.312 ZEC" for a little over four. "4,312 ZEC" is thousands, but not in Vietnamese. */
const readAmount = (raw: string, text: Text) =>
  readNumber(raw, raw.includes(".") || text.vietnamese ? 0.001 : null);

/** Every amount in ZEC. Which one is the whole is often settled only once the levels are known. */
export function findAmounts(text: Text): { amounts: Part[]; whole: Part | null; pieces: Part[] } {
  const amounts: Part[] = [];
  const pieces: Part[] = [];
  let whole: Part | null = null;
  for (const match of text.folded.matchAll(ZEC)) {
    const [, ones, top, under] = match;
    const value = Number(ones ?? 0) + readAmount(top, text) / Number(under ?? 1);
    if (!(value > 0 && value <= 1_000_000)) continue;
    const part = { value, start: match.index, end: match.index + match[0].length };
    text.claim(part);
    const of = OF_IT.exec(text.before(part.start));
    if (!of || whole) {
      amounts.push(part);
      continue;
    }
    whole = part;
    const known = amounts.findIndex((other) => other.start === of.index);
    if (known >= 0) amounts.splice(known, 1);
    else text.claim({ start: of.index, end: of.index + of[0].trimEnd().length });
    const end = of.index + of[1].length;
    pieces.push({ value: readAmount(of[1], text), start: of.index, end });
  }
  return { amounts, whole, pieces };
}

/** The one that stands without a level is the whole, the others are pieces of it. */
export function settleAmounts(
  text: Text,
  { amounts, whole, pieces }: ReturnType<typeof findAmounts>,
  points: Point[],
  { sells }: Hints,
): Amounts {
  const placed = (part: Place) =>
    points.some((point) => text.clauseOf(point.start) === text.clauseOf(part.start));
  const told = (part: Place, from = 0) =>
    sells.some(
      (w) =>
        w.start >= from &&
        w.end <= part.start &&
        ABOUT_HOW_MUCH.test(text.between(w.end, part.start)),
    );

  if (!whole && amounts.length === 1) whole = amounts[0];
  else if (!whole && amounts.length) {
    // The first one that stands alone is the whole. "keep 5 ZEC" or "only sell 3 ZEC" are pieces too.
    const alone = amounts.filter((part) => !placed(part));
    const verbs = alone.slice(1).filter((part) => told(part));
    const loose = alone.filter((part) => !verbs.includes(part));
    pieces.push(...amounts.filter(placed), ...verbs);
    const sum = pieces.reduce((total, part) => total + part.value, 0);
    const oneSide = points.every((point) => point.side === points[0].side);
    if (loose.length === 1 && loose[0].value >= sum - 1e-9) whole = loose[0];
    // "4 ZEC at 900 and 6 ZEC at 800" is 10 ZEC. Anything less clear is asked for again.
    else if (!loose.length && oneSide) whole = { ...pieces[0], value: sum };
  }
  if (!whole) return { whole, pieces };

  for (const match of text.folded.matchAll(BARE)) {
    const start = match.index;
    const part = { value: readAmount(match[1], text), start, end: start + match[0].length };
    const clause = text.clauses()[text.clauseOf(start)];
    if (!clause || part.value > whole.value || !text.free(part)) continue;
    const ends = match[2] !== undefined;
    const opens = !ends && !text.between(clause.start, start).trim();
    if (!told(part, clause.start) && !opens) continue;
    if ((ends || placed(part)) && !points.some((point) => overlaps(point, part))) pieces.push(part);
  }
  return { whole, pieces };
}
