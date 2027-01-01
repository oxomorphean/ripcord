import { DEFAULT_DAYS, type Exit, type Plan } from "../plan";
import { readDays } from "../until";
import { findAmounts, settleAmounts } from "./amounts";
import { findHints } from "./hints";
import { ignore } from "./ignore";
import { findFigures, sortFigures } from "./levels";
import { NUMBER } from "./numbers";
import { findShares, shareOut, toExits } from "./shares";
import { Text, type Place } from "./text";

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
}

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
    const blank = /\s/.test(input[i]);
    if (blank && (!plain || plain.endsWith(" "))) continue;
    // "1 250" is one number.
    const [before, after] = [plain, input.slice(i + 1, i + 12)];
    if (blank && /(?<![\w.,/$%-])\d{1,2}$/.test(before) && /^\s*\d{3}(?!\d)/.test(after)) continue;
    plain += blank ? " " : input[i];
    places.push(i);
  }
  const { plan, spans } = readPlain(new Text(plain), price, new Date(now));
  return {
    plan,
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
  const until = readDays(text, now);
  if (until) {
    mark("days", until);
    text.claim(until);
  }
  const ignored = ignore(text);
  const dollars = findDollars(text);
  if (dollars) mark("into", dollars);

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
  const exits = toExits(text, points, said, hints.trails).map((draft, exit): Exit => {
    const { side, level, share, trailing, as, tail } = draft;
    mark("level", draft, { exit, ...(as === undefined ? {} : { as, tail }) });
    if (draft.said) mark("share", draft.said, { exit });
    if (draft.trail) mark("trailing", draft.trail, { exit });
    return { side, level, share, trailing };
  });
  spans.sort((a, b) => a.start - b.start);

  const plan: Plan = {
    amount: whole && Math.round(whole.value * 1e8) / 1e8,
    exits,
    into: dollars?.text === "usdc" ? "USDC" : "USDT",
    days: until?.days ?? DEFAULT_DAYS,
    address: home ? text.typed.slice(home.start, home.end) : null,
  };
  return { plan, spans };
}

const PRICED = new RegExp(String.raw`${NUMBER}\s*(?:usdt|usdc|usd|dollars?|do la|dola|do)\b`, "g");
const DOLLARS = /\b(?:usdc|usdt|tether|dollars?|usd|do la|dola|do)\b/g;

/** "800 usdt" is a price; only a token with no figure in front of it is what the reader receives. */
function findDollars(text: Text) {
  const priced = text.matches(PRICED);
  return text.matches(DOLLARS).find((word) => {
    // "đô" is dollars; "đó", "độ" and the English "do" are not.
    const dollars =
      !word.text.startsWith("do") ||
      /^(?:dollars?|đô(?: la)?|đôla|do la|dola)$/.test(text.said(word));
    return dollars && !priced.some((price) => word.start >= price.start && word.end <= price.end);
  });
}
