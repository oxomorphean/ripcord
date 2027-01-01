import { MOST_PERCENT, type Level } from "../plan";
import type { Hints } from "./hints";
import { ENGLISH, EVENT, LOST, MOVES, ROUGHLY, type Side } from "./lexicon";
import { NUMBER, cents, readNumber } from "./numbers";
import type { Share } from "./shares";
import type { Place, Text, Word } from "./text";

/** A percent or a price somewhere in the sentence. */
interface Figure extends Place {
  level: Level;
  sign: "+" | "-" | "";
  /** The words say a price in a roundabout way, and a new one is written after this instead. */
  as?: string;
  /** What follows the new number then. */
  tail?: string;
}
/** A figure that makes the plan sell. */
export interface Point extends Omit<Figure, "sign"> {
  side: Side;
}

const FIGURE = new RegExp(
  String.raw`(?<![\w.,$/])([-+]?)(\$?)\s*(${NUMBER})(?!\s?/\s?\d|[\d.,]*\d)\s*(%|per ?cent\b|pct\b|phan tram\b|usdt\b|usdc\b|usd\b|dollars?\b|do la\b|dola\b|do\b|k\d?\b|(?:ngan|nghin)(?:\s\d)?\b|\$)?` +
    String.raw`|(\$)\s*(${NUMBER})(k\d?\b)?`,
  "g",
);
const TARGETS =
  /\b(?:tp|take[- ]?profits?|targets?|chot loi|chot)(?: ladder)?\s*(?:at|o|:)?\s*\$?\d+(?:[.,]\d+)?%?(?:\s*\/\s*\$?\d+(?:[.,]\d+)?%?)+/g;
/** "90% of the price" is ten percent down. */
const OF_PRICE =
  /^\s*(?:of\s+)?(?:the\s+|its\s+)?(?:(?:current|today['’]?s|present|market)\s+)*(?:price|value|gia(?:\s+hien\s+tai)?)\b/;
/** "when it doubles", "at 2x". Not "2x leverage" or "2x my entry". */
const TIMES =
  /\b(?:(doubles|gap doi|nhan doi)|(triples|gap ba|nhan ba))\b|(?<=(?:\b(?:at|to|it|hits?|reach(?:es)?|goes|does|up|tang|len|khi|neu)|,)\s+)(?:(2x|x2)|(3x|x3)|([1-9]\d?(?:[.,]\d{1,2})?)x|x([1-9][.,]\d{1,2}))\b(?!\s*(?:lev|long|short|margin|don bay|tai khoan))(?!\s+(?:my|the|gia|so)\s+(?:entry|cost|buy|purchase|von|mua|voi))/g;
/** "at 10% profit", "10% loss". Not "stop 10% profit 20%", where the word starts the next level. */
const RESULT = /^\s*(?:of\s+)?(profit|gain|loss|loi|lai|lo)\b(?!\s*(?:at|o|:)?\s*[-+$]?\d)/;
const RESULT_WORDS = new Set(["profit", "gain", "loss", "lời", "lãi", "lỗ", "loi", "lo"]);

/** Every percent or dollar figure that could be a level. */
export function findFigures(
  text: Text,
  price: number | null,
  hints: Hints,
  starts: Word[],
): Figure[] {
  const figures: Figure[] = [];
  // "tp 1200/1300/1400" is a list of targets. "Stop 900/950" could be anything, so it is not read.
  const listing = text.folded.replace(TARGETS, (list) => list.replaceAll("/", " "));
  for (const match of listing.matchAll(FIGURE)) {
    const place = {
      start: match.index,
      end: match.index + match[0].trimEnd().length,
      sign: (match[1] ?? "") as Figure["sign"],
    };
    if (!text.free(place)) continue;
    const unit = match[4] ?? "";
    const percent = /^(?:%|per ?cent|pct|phan tram)$/.test(unit);
    // "1k3" and "1 nghìn 3" are 1,300.
    const thousands = /^(?:k|ngan|nghin)\s?(\d?)$/.exec(match[7] ?? unit);
    const raw = match[3] ?? match[6];
    const value =
      readNumber(raw, percent || thousands ? 1 : price) * (thousands ? 1000 : 1) +
      Number(thousands?.[1] ?? 0) * 100;
    if (!(value > 0)) continue;
    const last = figures.at(-1);
    const figure = percent
      ? readPercent(text, place, value)
      : value > 1_000_000
        ? null
        : readPrice(text, place, value, {
            last,
            price,
            hints,
            starts,
            priced: Boolean(match[2] || match[5] || unit),
          });
    if (!figure) continue;
    if (last && figure.start === last.start) figures.pop();
    figures.push(figure);
  }
  return [...figures, ...findMultiples(text), ...findHalving(text)].sort(
    (a, b) => a.start - b.start,
  );
}

type Signed = Place & Pick<Figure, "sign">;

function readPercent(text: Text, place: Signed, value: number): Figure | null {
  const lost = LOST.test(text.before(place.start));
  const share = lost ? null : OF_PRICE.exec(text.after(place.end));
  if (share && value > 5 && value < 100) {
    const level: Level = { unit: "percent", value: cents(100 - value) };
    const end = place.end + share[0].length;
    return { start: place.start, end, level, sign: "-", as: "-", tail: "%" };
  }
  return value > MOST_PERCENT.rise ? null : { ...place, level: { unit: "percent", value } };
}

/** Between a move and its figure, these make the figure a price. */
const ARRIVES = /\b(?:to|towards?|at|past|hits?|con|xuong|ve|toi|den|cham|muc|gia)\b/;
/** Between a move and its figure, these make the figure a distance. */
const DISTANCE = new RegExp(`^${ROUGHLY}$`);

interface Around {
  last: Figure | undefined;
  price: number | null;
  hints: Hints;
  starts: Word[];
  /** It comes with a word or a sign for dollars. */
  priced: boolean;
}

function readPrice(
  text: Text,
  { start, end, sign }: Signed,
  value: number,
  { last, price, hints: { falls, rises, touches, trails, sells }, starts, priced }: Around,
): Figure | null {
  const ways = [...falls, ...rises];
  // A bare number counts as a price only next to a direction word, so "2 wallets" stays text.
  const near = [...ways, ...touches].some((w) => w.end <= start && start - w.end <= 14);
  // "@900", "-> 900", "900 stop", "900 thì bán".
  const marked =
    /(?:@|->|→|=>|=)\s*\$?$/.test(text.before(start)) ||
    [...ways, ...sells].some(
      (w) => w.start >= end && /^\s+(?:(?:thi|la)\s+)?$/.test(text.between(end, w.start)),
    );
  const broken = /^\s+(?:breaks?|is (?:lost|broken)|or i['’]?m out)\b/.test(text.after(end));
  const target = starts.some((from) => from.end < start && start - from.end <= 12);
  // "at 950, 900, 850": only the first stands next to a word that says what it is.
  const listed =
    last?.level.unit === "price" &&
    /^\s*(?:,|;|\/|\band\b|\bor\b|\bva\b|\bhoac\b|\s)+$/.test(text.between(last.end, start));
  // "5% below 1000" and "drops 10% from 1000" are one level, not two.
  const percent = last?.level.unit === "percent" ? last : null;
  const between = percent
    ? /^\s*(?:(below|under|duoi)|(above|over|tren)|(?:from|off|tu|so voi))\s*$/.exec(
        text.between(percent.end, start),
      )
    : null;
  const move = ways
    .filter((w) => percent && w.end <= percent.start && percent.start - w.end <= 14)
    .sort((a, b) => b.end - a.end)[0];
  const based = between && (between[1] || between[2] || move);
  // Half-typed figures are bare too: "drops 1" on its way to "drops 15%" is not a one-dollar stop.
  const likely = price === null || (value > price / 20 && value < price * 20);
  if (!priced && !((near || target || marked || broken || based || listed) && likely)) return null;

  if (percent && based) {
    const up = between[2] || (!between[1] && rises.includes(move));
    const level = cents(value * (1 + ((up ? 1 : -1) * percent.level.value) / 100));
    return { ...percent, end, level: { unit: "price", value: level }, as: "" };
  }
  const small = price !== null && value < price / 2;
  const trail = trails.find(
    (w) => w.end < start && /^\s*(?:by|of|stop)?\s*(?:of\s*)?$/.test(text.between(w.end, start)),
  );
  if (trail && small) {
    const level: Level = { unit: "percent", value: cents((value / price) * 100) };
    return { start, end, level, sign: "-", as: "", tail: "%" };
  }
  // "drops $100" is a hundred less than now, while "drops to 100" and "drops 900" name a price.
  const moved = ways.find(
    (w) => MOVES.test(w.text) && w.end < start && DISTANCE.test(text.between(w.end, start)),
  );
  if (moved && small) {
    const down = falls.includes(moved);
    const level: Level = { unit: "price", value: cents(price + (down ? -value : value)) };
    const as = ENGLISH.test(moved.text) ? "to " : down ? "còn " : "đến ";
    return { start: moved.end + 1, end, level, sign, as };
  }
  // "Drops well beyond 100" may be either, and a stop that far away would never sell.
  const nearest = ways.filter((w) => w.end < start).sort((a, b) => b.end - a.end)[0];
  const unclear =
    small &&
    !sign &&
    nearest &&
    MOVES.test(nearest.text) &&
    text.clauseOf(nearest.start) === text.clauseOf(start) &&
    !ARRIVES.test(text.between(nearest.end, start));
  if (unclear) return null;
  return { start, end, level: { unit: "price", value }, sign };
}

function findMultiples(text: Text): Figure[] {
  return [...text.folded.matchAll(TIMES)].flatMap((match): Figure[] => {
    const [start, end] = [match.index, match.index + match[0].length];
    const said = text.said({ start, end });
    const vietnamese = /^(?:gap|nhan)/.test(match[0]);
    // "gấp đôi" is twice, "gặp đội" is meeting a team.
    const other = vietnamese && !/^(?:gấp|gap|nhân|nhan) (?:đôi|doi|ba)$/.test(said);
    if (other || !text.free({ start, end })) return [];
    const factor = match[5] ?? match[6];
    const times = factor ? readNumber(factor, 1) : match[1] || match[3] ? 2 : 3;
    if (times <= 1 || times > 11) return [];
    const level: Level = { unit: "percent", value: cents((times - 1) * 100) };
    const rising = /\b(?:up|tang|len)\s+$/.test(text.before(start));
    const as = rising ? "" : vietnamese ? "tăng " : "rises ";
    return [{ start, end, level, sign: "+", as, tail: "%" }];
  });
}

const HALVES = new RegExp(
  String.raw`\b(?:halves|(?:drops?|falls?|loses|giam|mat|rot)\s${ROUGHLY}(?:half|(?:mot |1 )?nua)(?! of (?:it|my)))\b`,
  "g",
);

/** "Sell if it halves", and then the half is not how much. */
function findHalving(text: Text): Figure[] {
  return text
    .matches(HALVES)
    .filter(text.free)
    .map(({ start, end, text: words }) => {
      text.claim({ start, end });
      const as = /^(?:giam|mat)/.test(words) ? "giảm " : "drops ";
      return { start, end, level: { unit: "percent", value: 50 }, sign: "-", as, tail: "%" };
    });
}

/** "TP1 1150", up to the figure. */
const NAMED_TARGET = /\b(?:tp\d?|take[- ]?profit|target)\s*[@:]?\s*$/;
/** "Chốt 25%" is a target, but "chạm 1250 thì chốt 25%" sells a quarter there. */
function sellsAPart(text: Text, word: Word, figures: Figure[], sells: Word[]): boolean {
  if (word.text !== "chot") return false;
  const own = figures.find((figure) => figure.start >= word.end && figure.start - word.end <= 2);
  if (own?.level.unit !== "percent") return false;
  const clause = text.clauseOf(word.start);
  const before = text.clauses()[clause - 1];
  const asked =
    before &&
    /\b(?:neu|khi)\b/.test(before.text) &&
    !sells.some((w) => text.clauseOf(w.start) === clause - 1);
  return figures.some((figure) => {
    const at = text.clauseOf(figure.start);
    if (at === clause && figure.end <= word.start && NAMED_TARGET.test(text.before(figure.start)))
      return true;
    const event = figure !== own && EVENT.test(text.before(figure.start));
    return event && (at === clause || (asked && at === clause - 1));
  });
}

/** Tells the figures that say where from those that say how much. */
export function sortFigures(
  text: Text,
  figures: Figure[],
  price: number | null,
  { falls, rises, trails, sells, keeps }: Hints,
  bought: boolean,
): { points: Point[]; shares: Share[] } {
  const points: Point[] = [];
  const shares: Share[] = [];
  rises = rises.filter((word) => !sellsAPart(text, word, figures, sells));
  const ways = [...falls, ...rises];
  // "15% SL 30% TP": a word right behind a figure is that figure's, and not the next one's.
  const spent = new Set<Word>();

  for (const { sign, ...figure } of figures) {
    const { start, end, level } = figure;
    const percent = level.unit === "percent";
    const clause = text.clauseOf(start);
    const last = (words: Word[]) =>
      Math.max(-1, ...words.filter((w) => w.end <= start && !spent.has(w)).map((w) => w.end));
    const next = (words: Word[]) =>
      Math.min(
        Infinity,
        ...words
          .filter((w) => w.start >= end && text.clauseOf(w.start) === clause)
          .map((w) => w.start),
      );
    /** Whether only these words stand between the figure and a direction in front of it. */
    const led = (words: Word[], filler: RegExp) =>
      words.some((w) => w.end <= start && filler.test(text.between(w.end, start)));
    const fallAt = last(falls);
    const riseAt = last(rises);
    const lead = Math.max(fallAt, riseAt);
    const inClause = lead >= 0 && text.clauseOf(lead - 1) === clause;

    if (percent && level.value <= 100 && !sign) {
      const sellAt = last(sells.filter((w) => text.clauseOf(w.start) === clause));
      // "sell 40%" is a share, but "sell at 15% down" says where and not how much.
      const sold =
        sellAt >= 0 &&
        start - sellAt <= 6 &&
        sellAt > (inClause ? lead : -1) &&
        !/\b(?:at|on|after|when|if|once|khi|neu|o|tai)\b/.test(text.between(sellAt, start));
      // "60% at -25%": the first figure is how much, the second is where.
      const where = figures.find((f) => f.start >= end && text.clauseOf(f.start) === clause);
      const gap = where && text.between(end, where.start);
      const paired =
        !inClause &&
        gap !== undefined &&
        (/\b(?:at|if|when|once|o|khi|neu|tai)\b/.test(gap) ||
          // "50% TP 1200".
          (where!.level.unit === "price" &&
            /^\s*(?:tp\d?|sl\d?|take[- ]?profit|target|stop(?:[- ]?loss)?)\s*[@:]?\s*$/.test(gap)));
      // "TP 50% at 1200", "TP 1200 (50%)".
      const beside =
        !trails.some((w) => text.clauseOf(w.start) === clause) &&
        figures.some(
          (f) =>
            (f.level.unit === "price" || (f.sign && f.start >= end)) &&
            (f.start >= end
              ? /^\s*(?:at|@|o|tai)\s*(?:gia\s*|muc\s*)*$/.test(text.between(end, f.start))
              : f.end <= start && /^\s*[(:]?\s*$/.test(text.between(f.end, start))),
        );
      if (sold || paired || beside) {
        const held = keeps.some((w) => w.end === sellAt);
        shares.push({ value: held ? 100 - level.value : level.value, start, end, held });
        continue;
      }
    }
    // "All of it" is a hundred percent too, so as a level it has to stand right behind a rise.
    const risen =
      sign === "+" ||
      led(rises, DISTANCE) ||
      led(rises, /^\s*(?:of|at|:)?\s*$/) ||
      /^\s*(?:of\s+)?(?:profit|gain|loi|lai)\b/.test(text.after(end));
    if (percent && level.value === 100 && !risen) continue;
    // "bought at 800, take profit 20%": of 800 or of today's price? Better to ask.
    const moved = led(
      ways.filter((w) => MOVES.test(w.text)),
      DISTANCE,
    );
    if (bought && percent && !moved) continue;

    const side = sideOf();
    if (!side || (percent && level.value > MOST_PERCENT[side])) continue;
    points.push({ ...figure, side });

    function sideOf(): Side | null {
      if (sign) return sign === "-" ? "fall" : "rise";
      // "Protect gains with an 8% trailing stop".
      const trailing = trails.some((w) =>
        /^\s*(?:by|of|at|stop)?\s*$/.test(
          w.end <= start ? text.between(w.end, start) : text.between(end, w.start) || "-",
        ),
      );
      if (percent && trailing) return "fall";
      const tail = percent ? RESULT.exec(text.after(end)) : null;
      if (tail) {
        const at = end + tail[0].length;
        if (RESULT_WORDS.has(text.said({ start: at - tail[1].length, end: at })))
          return /^(?:profit|gain|loi|lai)$/.test(tail[1]) ? "rise" : "fall";
      }
      if (inClause) return fallAt > riseAt ? "fall" : "rise";
      const [fallNext, riseNext] = [next(falls), next(rises)];
      if (fallNext !== riseNext) {
        const word = ways.find((w) => w.start === Math.min(fallNext, riseNext))!;
        if (!text.between(end, word.start).trim()) spent.add(word);
        return fallNext < riseNext ? "fall" : "rise";
      }
      if (!percent && price !== null) return level.value < price ? "fall" : "rise";
      if (lead >= 0) return fallAt > riseAt ? "fall" : "rise";
      return percent ? null : "fall";
    }
  }
  return { points, shares };
}
