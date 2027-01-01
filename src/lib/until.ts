import { MAX_DAYS } from "./plan";
import { NUMBER, readNumber } from "./sentence/numbers";
import type { Text } from "./sentence/text";

/** Reads "until Friday", "till January 15", "đến ngày 15/1". The text comes without accents. */

const WEEKDAYS: Record<string, number> = {
  "sun(?:day)?|chu nhat|cn": 0,
  "mon(?:day)?|thu (?:hai|2)": 1,
  "tue(?:s|sday)?|thu (?:ba|3)": 2,
  "wed(?:nesday)?|thu (?:tu|4)": 3,
  "thu(?:rs|rsday)?|thu (?:nam|5)": 4,
  "fri(?:day)?|thu (?:sau|6)": 5,
  "sat(?:urday)?|thu (?:bay|7)": 6,
};
const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const LEAD = String.raw`\b(?:until|till|through|by|den|toi|het)\s+(?:the\s+|het\s+|ngay\s+)*`;
const DATE = [
  String.raw`(?<iso>\d{4}-\d{2}-\d{2})`,
  String.raw`(?<tomorrow>tomorrow|mai)`,
  String.raw`(?:end of (?:the |this )?month|(?:cuoi )?thang(?: nay)?(?!\s*\d))`,
  String.raw`(?:end of (?:the |this )?week|(?:cuoi )?tuan(?: nay)?)`,
  String.raw`end of (?<whole>${MONTHS})`,
  String.raw`(?:cuoi )?thang (?<wholeNumber>\d{1,2})`,
  String.raw`(?<name>${MONTHS})\s+(?<day>\d{1,2})(?:st|nd|rd|th)?`,
  String.raw`(?<bare>${MONTHS})(?!\s+\d)`,
  String.raw`(?<day2>\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(?<name2>${MONTHS})`,
  String.raw`(?<day3>\d{1,2})\s?(?:/|thang)\s?(?<number>\d{1,2})(?:/(?<year>\d{4}))?`,
  // "the 15th", "ngày 15".
  String.raw`(?<only>\d{1,2})(?:st|nd|rd|th)`,
  String.raw`(?<=\bngay\s+)(?<onlyDay>\d{1,2})(?!\s*(?:thang|tuan|ngay|gio)\b)`,
  String.raw`(?:next\s+)?(?<weekday>${Object.keys(WEEKDAYS).join("|")})`,
].join("|");
const UNTIL = new RegExp(String.raw`${LEAD}(?:${DATE})(?![\w/]|[.,]\d)`);

/** Ends with the week, without a word for until. */
const THIS_WEEK = /\b(?:this week|tuan nay|(?:for|over|through) the weekend)\b/;

/** "don't sell until Friday" is about when to begin. */
const NOT = /(?:n['’]?t|\bnot|\bnever|\bkhong|\bdung|\bchua)\s+(?:\w+\s+){0,3}$/;

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

export interface Until {
  start: number;
  end: number;
  /** Whole days from now, never past the day that was named. */
  days: number;
}

export function readUntil(text: string, now: Date): Until | null {
  const match = UNTIL.exec(text) ?? THIS_WEEK.exec(text);
  if (!match || NOT.test(text.slice(0, match.index))) return null;
  const today = midnight(now);
  const year = today.getFullYear();
  const said = match.groups ?? {};
  const monthOf = (name: string) => NAMES.indexOf(name.slice(0, 3));
  /** This year, or the next one when that day has passed. */
  const next = (month: number, day: number) => {
    const at = (y: number) => new Date(y, month, day || 0);
    const date = at(year) < today ? at(year + 1) : at(year);
    return day && date.getDate() !== day ? null : date;
  };

  let date: Date | null;
  const only = Number(said.only ?? said.onlyDay ?? 0);
  if (said.tomorrow) date = new Date(year, today.getMonth(), today.getDate() + 1);
  else if (said.iso) {
    const [y, m, d] = said.iso.split("-").map(Number);
    date = new Date(y, m - 1, d);
    if (date.getMonth() !== m - 1 || date < today) return null;
  } else if (only) {
    // This month, or the next one when that day has passed or does not exist.
    const at = (month: number) => new Date(year, month, only);
    const month = today.getMonth();
    date = [at(month), at(month + 1)].find((day) => day >= today && day.getDate() === only) ?? null;
  } else if (said.weekday) {
    const [, wanted] = Object.entries(WEEKDAYS).find(([names]) =>
      new RegExp(`^(?:${names})$`).test(said.weekday),
    )!;
    const ahead = (wanted - today.getDay() + 7) % 7 || 7;
    date = new Date(year, today.getMonth(), today.getDate() + ahead);
  } else if (said.name) date = next(monthOf(said.name), Number(said.day));
  else if (said.name2) date = next(monthOf(said.name2), Number(said.day2));
  else if (said.bare && !match[0].startsWith("through")) date = next(monthOf(said.bare), 1);
  else if (said.bare) date = next(monthOf(said.bare) + 1, 0);
  else if (said.whole) date = next(monthOf(said.whole) + 1, 0);
  else if (said.number || said.wholeNumber) {
    let [day, month] = [Number(said.day3 ?? 0), Number(said.number ?? said.wholeNumber)];
    // "1/15" can only be the American order. "1/5" could be either, so it is not guessed.
    const vietnamese = /^(?:den|toi|het)\b/.test(match[0]);
    if (said.number && !vietnamese) {
      if (day <= 12 && month <= 12 && day !== month) return null;
      if (month > 12) [day, month] = [month, day];
    }
    if (month < 1 || month > 12) return null;
    date = said.number ? next(month - 1, day) : next(month, 0);
    if (said.year && date?.getFullYear() !== Number(said.year)) return null;
  } else if (/week|tuan/.test(match[0]))
    date = new Date(year, today.getMonth(), today.getDate() + ((7 - today.getDay()) % 7));
  else date = new Date(year, today.getMonth() + 1, 0);
  if (!date) return null;
  const days = Math.max(1, Math.round((date.getTime() - today.getTime()) / 86_400_000));
  return { start: match.index, end: match.index + match[0].length, days };
}

/** "for two weeks", "trong một tháng". */
const COUNTS = ["a|an|one|mot", "two|hai", "three|ba", "four|bon", "five|nam", "six|sau"];
const SPOKEN = new RegExp(
  String.raw`\b(?:for|within|next|trong(?: vong)?)\s+(?:the next\s+)?(${COUNTS.join("|")})\s+(days?|weeks?|months?|ngay|tuan|thang)\b(?!\s+nay\b)`,
);
/** "for 30 days", "trong 2 tuan". */
const LASTS = new RegExp(
  String.raw`(?<![\w.,$])(${NUMBER})\s*(d|days?|weeks?|months?|h|hours?|ngay|tuan|thang|gio)\b(?!\s+nay\b)`,
);
const UNITS: [RegExp, number][] = [
  [/^(?:w|tu)/, 7],
  [/^(?:m|th)/, 30],
  [/^(?:h|g)/, 1 / 24],
];
const daysIn = (unit: string) => UNITS.find(([name]) => name.test(unit))?.[1] ?? 1;

/** How long the plan lasts, said as a date or as a time. */
export function readDays(text: Text, now: Date): Until | null {
  const until = readUntil(text.folded, now);
  if (until && text.free(until)) return { ...until, days: Math.min(MAX_DAYS, until.days) };
  const lasts = LASTS.exec(text.folded);
  if (lasts) {
    const [start, end] = [lasts.index, lasts.index + lasts[0].length];
    const days = readNumber(lasts[1]) * daysIn(lasts[2]);
    // "900đ" is money, and "below 900 for an hour" is about the price.
    if (!text.said({ start, end }).endsWith("đ") && days >= 0.5)
      return { start, end, days: Math.min(MAX_DAYS, Math.ceil(days)) };
  }
  const spoken = SPOKEN.exec(text.folded);
  if (!spoken) return null;
  const count = 1 + COUNTS.findIndex((names) => names.split("|").includes(spoken[1]));
  return {
    start: spoken.index,
    end: spoken.index + spoken[0].length,
    days: count * daysIn(spoken[2]),
  };
}
