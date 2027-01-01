import { ACTS } from "./lexicon";
import { MONEY, NUMBER } from "./numbers";
import type { Text, Word } from "./text";

/** Up to the end of the clause, or to one of these words. */
const until = (words: string) => String.raw`(?:(?![,.;](?:\s|$)|\b(?:${words})\b).)*`;
const regex = (...parts: string[]) => new RegExp(parts.join(""), "g");

interface Rule {
  /** What the words are about. */
  name: string;
  example: string;
  /** All it matches is ignored, or only its last group if that is called `figure`. */
  pattern: RegExp;
}

/** Figures that are no level of this plan. */
export const IGNORED = [
  {
    name: "where a move starts",
    example: "sell when it goes from 1000 to 900",
    pattern: regex(
      String.raw`(?<=\b(?:price|gia|goes?|moves?|falls?|drops?|dips?|crashes|rises?|climbs?|giam|rot|roi|tut|tang|di|xuong|len) (?:down |up )?)`,
      String.raw`(?:from|tu)\s+\$?\s*${NUMBER}\s*${MONEY}?\s*(?=(?:down |up )?(?:to|xuong|con|den|toi|len|ve)\b)`,
    ),
  },
  {
    // It says how much, in a way that cannot be sold exactly.
    name: "ZEC counted in dollars",
    example: "sell 100 USD of ZEC",
    pattern: regex(
      String.raw`(?:\$\s*${NUMBER}|(?<![\w.,$/])${NUMBER}\s*${MONEY})\s*(?:worth\b|(?:of\s+|tien\s+)?(?:my\s+)?(?:zec|zcash)\b)`,
    ),
  },
  {
    name: "what must not happen",
    example: "do not sell under 900",
    pattern: regex(
      String.raw`\b(?:don['’]?t|not|never|khong|dung)\s+(?:to\s+|ever\s+|duoc\s+)?(?:sell|ban)\b`,
      String.raw`(?!(?:(?![,.;](?:\s|$)).)*\b(?:until|till|unless|except|before|tru khi|(?:cho |cho toi |cho den )khi|truoc khi)\b)`,
      until("but|and|nhung|va|ma"),
    ),
  },
  {
    name: "another coin",
    example: "sell if BTC drops 10%",
    pattern: regex(
      String.raw`(?<!\b(?:on|to|into|via|tren|sang|qua) )\b(?:btc|bitcoin|eth|ethereum|bnb|sol|solana|xmr|monero|market ?cap|volume|dominance|von hoa|khoi luong)(?:['’]s)?\s+(?:price\s+|gia\s+)?`,
      String.raw`(?:is\s+|goes?\s+)?(?:${ACTS})\b`,
      until("but|and|or|nhung|va|hoac"),
    ),
  },
  {
    name: "again and again",
    example: "sell 10% every 5% down",
    pattern: regex(
      String.raw`\b(?:every|each) time (?:it|zec|the price)\b[^,.;]*`,
      String.raw`|\bmoi (?:lan|khi) (?:no |zec |gia )?(?:giam|tang|rot|roi|len|xuong)\b[^,.;]*`,
      String.raw`|\b(?:every|each|moi)\s+${NUMBER}\s*%(?:\s*(?:down|up|drop|giam|tang))?`,
    ),
  },
  {
    // "Bought at 800" is no stop at 800, and "buy back at 700" is not something this page does.
    name: "buying",
    example: "I bought it at 800",
    pattern: regex(
      String.raw`\b(?:bought|purchased|buy|entry|entered|cost basis|paid|mua|gia von)\b`,
      String.raw`(?:(?![,.;](?:\s|$)|\b(?:sell|stop|if|when|drops?|falls?|sl|tp|take|target|khi|neu|ban|giam|tang|cat|chot|loi|lai (?!${NUMBER})|lo)\b).)*?`,
      String.raw`\$?(?<![\w.,/])${NUMBER}(?![\d.,]*\d|\s*(?:zec|zcash|%))\s*${MONEY}?`,
    ),
  },
  {
    // Without a word for selling, the first figure is what they cost.
    name: "held at",
    example: "12 ZEC at 1100, stop 900",
    pattern: regex(
      String.raw`^(?:(?!\b(?:sell|swap|exit|ban|chot|cat|thoat)\b).)*?\b(?:zec|zcash)\s+(?:at|@|o|gia)\s+`,
      String.raw`(?<figure>\$?\s*${NUMBER}(?:\s*${MONEY})?(?:\s+each)?)`,
      String.raw`(?=\s*[,;.]?\s+(?:with\s+|and\s+)?(?:a\s+)?(?:stop|sl|tp|take profit|target|cat lo|chot loi)\b)`,
    ),
  },
  {
    name: "fees",
    example: "stop 900 with 2% slippage",
    pattern: regex(
      String.raw`${NUMBER}\s*%\s*(?:max(?:imum)?\s+)?(?:slippage|fees?|truot gia|phi)\b`,
      String.raw`|\b(?:slippage|fees?|truot gia|phi)\s*(?:(?:of|under|below|at most|max|toi da|duoi)\s+|[:=<]\s*)*${NUMBER}\s*%`,
    ),
  },
  {
    // "Sell half and keep the rest" sells half.
    name: "what stays",
    example: "keep the rest",
    pattern:
      /\b(?:keep|hold|leave|giu)(?: lai)? (?:the )?(?:rest|remaining|remainder|other half|phan con lai|nua con lai|con lai|nua kia)\b/g,
  },
  {
    // This page sells at the market, so the limit has nothing to say.
    name: "a limit beside a stop",
    example: "stop 900, limit 890",
    pattern: regex(
      String.raw`(?<=\b(?:stop(?:[- ]?loss)?|sl|cat lo|(?:take[- ]?)?profit|tp|chot loi)\s*(?:at|o|:)?\s*\$?${NUMBER}\s*${MONEY}?\s*[,/]?\s*(?:and\s+|with\s+(?:a\s+)?)?)`,
      String.raw`limit\s*(?:price\s*)?(?:at|of|:)?\s*\$?${NUMBER}(?![\d.,]*\d|\s*%)`,
    ),
  },
  {
    // It is about all of it, and the level it means depends on what else is in the plan.
    name: "a loss in dollars",
    example: "sell if I lose $300",
    pattern: regex(
      String.raw`(?:\bi\s+(?:lose|lost)|\bi['’]?m\s+down|\b(?:max(?:imum)?|total)\s+loss|\brisk|(?<!\b(?:cat|dung|chan) )\blo)`,
      String.raw`(?:\s+(?:of|over|more than|about|qua|hon|khoang|toi da))*\s*[:=]?\s*(?:\$\s*${NUMBER}k?|${NUMBER}\s*k?\s*${MONEY})(?!\s*%)`,
    ),
  },
  {
    // It depends on a price that is nowhere in the sentence.
    name: "measured from the cost",
    example: "stop 15% below my entry",
    pattern: regex(
      String.raw`${NUMBER}\s*%\s*(?:below|under|above|over|from|off|of|down from|up from|so voi|duoi|tren|tu)\s+(?:my\s+|the\s+)?`,
      String.raw`(?:entry|cost|average|avg|buy(?:ing)?|purchase|gia (?:mua|von|vao))\b`,
    ),
  },
] as const satisfies Rule[];
export type Ignored = (typeof IGNORED)[number]["name"];

/** "Dùng" (use) without its accents is "đừng" (do not). */
const isUse = (said: string) => /^[dđ][uù]ng/.test(said) && !/^(?:đừng|dung)/.test(said);

/** Takes these figures out of the sentence, and returns them by name. */
export function ignore(text: Text): (name: Ignored) => Word[] {
  const found = IGNORED.map(({ name, pattern }) => {
    const words = [...text.folded.matchAll(pattern)].map((match): Word => {
      const figure = match.groups?.figure ?? match[0];
      const end = match.index + match[0].length;
      return { start: end - figure.length, end, text: figure };
    });
    return { name, words: words.filter((word) => !isUse(text.said(word))) };
  });
  for (const { words } of found) words.forEach(text.claim);
  return (name) => found.find((rule) => rule.name === name)!.words;
}
