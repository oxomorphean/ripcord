import { DEFAULT_DAYS, type Exit, type Plan, type Problem } from "../plan";
import { findUnreadEnd, readDays } from "../until";
import { findAmounts, settleAmounts } from "./amounts";
import { ABOUT_HOW_MUCH, findHints } from "./hints";
import { ignore } from "./ignore";
import { findFigures, sortFigures } from "./levels";
import { NUMBER, readNumber } from "./numbers";
import { findShares, shareOut, toExits } from "./shares";
import { Text, overlaps, type Place, type Word } from "./text";

/**
 * Reads a plan out of a sentence, in English or Vietnamese, on the reader's own device.
 *
 * There is deliberately no AI service here: sending the sentence to one would hand a third party
 * the exact price the app promises to keep private.
 */

type SpanKind = "amount" | "level" | "share" | "into" | "days" | "address" | "trailing";
export interface Span extends Place {
  kind: SpanKind;
  /** Which exit the words belong to, for level, share and trailing. */
  exit?: number;
  /** The words say a price in a roundabout way, and a new one is written after this instead. */
  as?: string;
  /** What follows the new number then. */
  tail?: string;
}
export interface Reading {
  plan: Plan;
  spans: Span[];
  /** What the sentence says that no plan can show. Nothing may be armed before it is settled. */
  asks: Problem[];
}

const GLUED = /(?<!\p{L})(?:stop|sl|tp|cắt lỗ|chốt lời|giảm|tăng)$/iu;

/**
 * `price` settles which side a bare "at 800" sits on. Without it, "at" reads as a stop. Phones slip in
 * second spaces and pages paste other kinds of them, so the words are read with single plain ones,
 * and with a plain minus.
 */
export function readSentence(
  typed: string,
  price: number | null = null,
  now = Date.now(),
): Reading {
  const input = typed.normalize("NFC").replace(/(?<=^|\s)[\u2212\u2013\u2014](?=\d)/g, "-");
  const places: number[] = [];
  let plain = "";
  for (let i = 0; i < input.length; i += 1) {
    // Pages also paste blanks without any width.
    const blank = /[\s\u200b-\u200d\u2060\ufeff]/.test(input[i]);
    if (blank && (!plain || plain.endsWith(" "))) continue;
    // "1 250" is one number.
    const [before, after] = [plain, input.slice(i + 1, i + 12)];
    if (blank && /(?<![\w.,/$%-])\d{1,2}$/.test(before) && /^\s*\d{3}(?!\d)/.test(after)) continue;
    // "SL850", "giảm15%".
    if (/\d/.test(input[i]) && GLUED.test(plain) && /^\d\d/.test(input.slice(i))) {
      plain += " ";
      places.push(i);
    }
    plain += blank ? " " : input[i];
    places.push(i);
  }
  const { plan, spans, asks } = readPlain(new Text(plain), price, new Date(now));
  return {
    plan,
    asks: [...new Set(asks)],
    spans: spans.map((span) => ({
      ...span,
      start: places[span.start],
      end: places[span.end - 1] + 1,
    })),
  };
}

/** Each step takes the figures it understands, so that no later one reads them as something else. */
function readPlain(text: Text, price: number | null, now: Date): Reading {
  const spans: Span[] = [];
  const mark = (kind: SpanKind, { start, end }: Place, more: Partial<Span> = {}) =>
    spans.push({ kind, start, end, ...more });

  const [home] = text.matches(/0x[0-9a-f]{40}(?![0-9a-f])/g);
  if (home) {
    mark("address", home);
    text.claim(home);
  }
  const found = findAmounts(text);
  const { named: ignored, asks } = ignore(text);
  const until = readDays(text, now);
  const unread = until ? null : findUnreadEnd(text);
  if (until) {
    mark("days", until);
    text.claim(until);
  } else if (unread) {
    text.claim(unread);
    asks.push("no_end");
  }
  const dollars = findDollars(text);
  if (dollars === "unclear") asks.push("which_dollar");
  else if (dollars) mark("into", dollars);

  const hints = findHints(text);
  const figures = findFigures(text, price, hints, ignored("where a move starts"));
  const named = findShares(text, hints);
  const { points, shares } = sortFigures(text, figures, price, hints, ignored("buying").length > 0);
  const amounts = settleAmounts(text, found, points, hints);
  // "10 ZEC, sell $5000 worth at 900" is not all ten, and how much it is changes with the price.
  if (ignored("ZEC counted in dollars").length) amounts.whole = null;
  const { whole, pieces } = amounts;
  if (whole && !pieces.some((piece) => piece.start === whole.start)) mark("amount", whole);

  const said = [...named, ...shares, ...shareOut(amounts, hints)];
  const drafts = toExits(text, points, said, hints.trails);
  if (!drafts) asks.push("no_share");
  const exits = (drafts ?? []).map((draft, exit): Exit => {
    const { side, level, share, trailing, as, tail } = draft;
    mark("level", draft, { exit, ...(as === undefined ? {} : { as, tail }) });
    if (draft.said) mark("share", draft.said, { exit });
    if (draft.trail) mark("trailing", draft.trail, { exit });
    return { side, level, share, trailing };
  });
  spans.sort((a, b) => a.start - b.start);
  if (isVague(text)) asks.push("no_share");
  // A figure that was not understood may be half of the plan, as a level or as how much to sell.
  const read = [...points, ...said, ...pieces];
  const left = text
    .matches(LEVEL_LIKE)
    .filter(
      (word) =>
        text.free(word) &&
        !/^100\s*%$/.test(word.text) &&
        !read.some((known) => overlaps(known, word)),
    );
  const told = (word: Word) =>
    hints.sells.some(
      (w) => w.end <= word.start && ABOUT_HOW_MUCH.test(text.between(w.end, word.start)),
    );
  if (left.some((word) => isLikely(word, price))) asks.push("no_exit");
  const tooMany = whole && pieces.some((piece) => piece.value > whole.value);
  if (tooMany || left.some(told)) asks.push("no_share");

  const plan: Plan = {
    amount: whole && Math.round(whole.value * 1e8) / 1e8,
    exits,
    into: dollars !== "unclear" && dollars?.text === "usdc" ? "USDC" : "USDT",
    days: until?.days ?? DEFAULT_DAYS,
    address: home ? text.typed.slice(home.start, home.end) : null,
  };
  return { plan, spans, asks };
}

/** Says that not all is sold, and not how much. */
const VAGUE = new RegExp(
  String.raw`\b(?:sell|dump|swap|ban|xa|chot)\s+(?:about\s+|khoang\s+)?(?:some|most|a (?:bit|little|few|part)|part|several|mot it|mot phan(?! \w+\s+(?:khi|neu|o)\b)|bot|gan het|phan lon|vai)\b` +
    // Figures in words are not read.
    String.raw`|\b(?:sell|dump|swap)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b(?!\s+(?:thirds?|quarters?|half|fifth|tenth))` +
    String.raw`|\bban\s+(?:hai|ba|bon|nam|sau|bay|tam|chin|muoi)\b(?!\s+phan)` +
    String.raw`|\b(?:half|third|quarter|%) of (?:the rest|the remaining|what)\b|\bnua (?:cua )?(?:phan|so) con lai\b` +
    String.raw`|\b(?:sell|dump|ban|xa|keep|giu|chua)(?: lai)?\s+(?:${NUMBER}\s*(?:con|cai|dong)\b(?!\s+(?:zec|${NUMBER}))|(?:[1-9]\d\d|1[1-9]\d)\s*%)` +
    String.raw`|\bsell\s+(?:(?!\b(?:if|when|once|at|on)\b)[^,.;])*\bnow\b(?!\s*(?:at|if|when))|\bban ngay ${NUMBER}`,
);
function isVague(text: Text): boolean {
  const match = VAGUE.exec(text.folded);
  return match !== null && text.free({ start: match.index, end: match.index + 1 });
}

const LEVEL_LIKE = new RegExp(String.raw`(?<![\w.,/$])\$?${NUMBER}(?:\s*%|(?![\w.,/]*\d))`, "g");
/** Near enough to the price to be a level. */
function isLikely({ text }: Word, price: number | null): boolean {
  if (text.endsWith("%")) return true;
  const value = readNumber(text.replace("$", ""), price);
  return price !== null && value > price / 2 && value < price * 2;
}

const PRICED = new RegExp(String.raw`${NUMBER}\s*(?:usdt|usdc|usd|dollars?|do la|dola|do)\b`, "g");
const DOLLARS = /\b(?:usdc|usdt|tether|dollars?|usd|do la|dola|do)\b/g;
const INTO = /\b(?:into|to|sang|thanh|ra|lay|nhan)\s+(?:het\s+)?$/;
const EITHER = /\busd[tc] (?:or|hoac|hay) usd[tc]\b/;
const OTHER_TOKEN =
  /\b(?:into|to|sang|thanh|lay|nhan)\s+(?:btc|bitcoin|eth|ethereum|bnb|sol|solana|dai|busd|fdusd|eur|euros?|xmr|monero|vnd)\b/;

/**
 * The dollars the reader wants. "800 usdt" is a price, and "ZEC/USDT" is the name of a market; of
 * what is left, a token after "into" counts before any other, and a token before a mere "dollars".
 */
function findDollars(text: Text): Word | "unclear" | undefined {
  if (OTHER_TOKEN.test(text.folded) || EITHER.test(text.folded)) return "unclear";
  const priced = text.matches(PRICED);
  const named = text.matches(DOLLARS).filter((word) => {
    // "đô" is dollars; "đó", "độ" and the English "do" are not.
    const dollars =
      !word.text.startsWith("do") ||
      /^(?:dollars?|đô(?: la)?|đôla|do la|dola)$/.test(text.said(word));
    return (
      dollars &&
      !priced.some((price) => word.start >= price.start && word.end <= price.end) &&
      !/(?:zec\s?[/-]\s?|\b(?:not|khong)(?: lay| into)? )$/.test(text.before(word.start))
    );
  });
  const tokens = named.filter((word) => /^(?:usdc|usdt|tether)$/.test(word.text));
  const led = tokens.filter((word) => INTO.test(text.before(word.start)));
  const best = led.length ? led : tokens.length ? tokens : named;
  const isCircle = (word: Word) => word.text === "usdc";
  return best.some(isCircle) && !best.every(isCircle) ? "unclear" : best[0];
}
