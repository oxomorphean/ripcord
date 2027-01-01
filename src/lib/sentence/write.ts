import { DEFAULT_DAYS, type Plan } from "../plan";
import { readSentence, type Span } from "./read";

const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));

/** Writes a number back into the words it came from, keeping everything else as typed. */
export function rewrite(typed: string, span: Span, value: number): string {
  const input = typed.normalize("NFC");
  const old = input.slice(span.start, span.end);
  if (span.as !== undefined)
    return (
      input.slice(0, span.start) +
      span.as +
      trim(value, 2) +
      (span.tail ?? "") +
      input.slice(span.end)
    );
  const digits = /\d+(?:[.,]\d+|\s+\d{3}(?!\d))*/.exec(old);
  if (!digits) return input;
  const isPercent = /%|percent|phần trăm|phan tram/i.test(old);
  const next = trim(value, span.kind === "amount" ? 4 : isPercent ? 1 : value >= 100 ? 0 : 2);
  let replaced = old.slice(0, digits.index) + next + old.slice(digits.index + digits[0].length);
  // "$1.2k" must not turn into "$900k".
  if (span.kind === "level" && !isPercent) replaced = replaced.replace(/(\d)\s*k\b/i, "$1");
  return input.slice(0, span.start) + replaced + input.slice(span.end);
}

const ALL_OF_IT =
  /(?:(?:all|the whole|toàn bộ|toan bo|tất cả|tat ca|hết|het)\s+(?:of\s+)?)?(?:(?:my|the|số|so)\s+)?(?<![\p{L}\d])(?:zec|zcash)(?![\p{L}\d])(?:\s+(?:của tôi|cua toi))?/iu;

/** Puts an amount where the sentence has "all my ZEC", or in front if there is no such place. */
export function withAmount(typed: string, zec: number, price: number | null): string {
  const input = typed.normalize("NFC").trim();
  const { plan, spans } = readSentence(input, price);
  const span = spans.find(({ kind }) => kind === "amount");
  const ways = [
    ...(span ? [rewrite(input, span, zec)] : []),
    input.replace(ALL_OF_IT, () => `${zec} ZEC`),
    input ? `${zec} ZEC, ${input}` : `${zec} ZEC`,
  ];
  // Whatever else the sentence says has to stay as it was.
  const same = (way: string) => {
    const next = readSentence(way, price).plan;
    return next.amount === zec && (!plan.exits.length || next.exits.length === plan.exits.length);
  };
  return ways.find(same) ?? ways.at(-1)!;
}

/** A plan written back as words. Reading them again gives the same plan. */
export function writeSentence(plan: Plan, locale: "en" | "vi"): string {
  const vi = locale === "vi";
  const parts = plan.exits.map(({ side, level, share, trailing }) => {
    const part = share < 99.9 ? ` ${Math.round(share * 100) / 100}%` : "";
    if (level.unit === "price") {
      const name = side === "fall" ? (vi ? "cắt lỗ" : "stop") : vi ? "chốt lời" : "take profit";
      return `${name} ${level.value}${part && ` ${vi ? "bán" : "sell"}${part}`}`;
    }
    const top = trailing ? (vi ? " từ đỉnh" : " from the top") : "";
    if (vi)
      return `${side === "fall" ? "giảm" : "tăng"} ${level.value}%${top} ${part ? `bán${part}` : "thì bán"}`;
    return `sell${part} if it ${side === "fall" ? "drops" : "rises"} ${level.value}%${top}`;
  });
  const amount = plan.amount === null ? "" : `${plan.amount} ZEC, `;
  const days =
    plan.days === DEFAULT_DAYS
      ? ""
      : vi
        ? `, trong ${plan.days} ngày`
        : `, for ${plan.days} day${plan.days === 1 ? "" : "s"}`;
  return `${amount}${parts.join(", ")}, ${vi ? "sang" : "into"} ${plan.into}${days}`;
}

/** Whether these words still mean exactly this plan. Where the dollars go is not part of them. */
export function means(typed: string, plan: Plan, price: number, now?: number): boolean {
  const terms = ({ amount, exits, into, days }: Plan) =>
    JSON.stringify([amount, exits, into, days]);
  return terms(readSentence(typed, price, now).plan) === terms(plan);
}
