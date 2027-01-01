import type { Problem } from "../plan";
import { ACTS, NOT } from "./lexicon";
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
  /** The plan would not be what the owner said without it, so it has to be asked about. */
  asks?: Problem;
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
    name: "another coin",
    example: "sell if BTC drops 10%",
    asks: "only_price",
    pattern: regex(
      String.raw`(?<!\b(?:on|to|into|via|tren|sang|qua) )\b(?:btc|bitcoin|(?<!to )(?:the|whole|crypto) market(?! (?:at|price)\b)|thi truong|eth|ethereum|bnb|sol|solana|xmr|monero|market ?cap|volume|dominance|von hoa|khoi luong)(?:['’]s)?\s+(?:price\s+|gia\s+)?`,
      String.raw`(?:is\s+|goes?\s+)?(?:${ACTS})\b`,
      until("but|and|or|nhung|va|hoac"),
    ),
  },
  {
    name: "again and again",
    example: "sell 10% every 5% down",
    asks: "only_price",
    pattern: regex(
      String.raw`\b(?:every|each) time (?:it|zec|the price)\b[^,.;]*`,
      String.raw`|\bmoi (?:lan|khi) (?:no |zec |gia )?(?:giam|tang|rot|roi|len|xuong)\b[^,.;]*`,
      String.raw`|\bcu (?:moi )?(?:lan )?(?:giam|tang|rot|roi|len|xuong)\b[^,.;]*`,
      String.raw`|\b(?:every|each|moi)\s+(?:\$\s*${NUMBER}|${NUMBER}\s*${MONEY})`,
      String.raw`|\b(?:every|each) (?:day|week|month)\b|\bmoi (?:ngay|tuan|thang)\b`,
      String.raw`|\b(?:every|each|moi)\s+${NUMBER}\s*%(?:\s*(?:down|up|drop|giam|tang))?`,
    ),
  },
  {
    // "Bought at 800" is no stop at 800, and "buy back at 700" is not something this page does.
    name: "buying",
    example: "I bought it at 800",
    pattern: regex(
      String.raw`\b(?:bought|purchased|buy|entry|entered|cost basis|paid|avg|average|mua|gom|gia von|vao gia)\b`,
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
    // "Down 15% in 24h" is a fast fall, which this page does not watch for. "In 30 days" is how long
    // the plan lasts.
    name: "a move within a time",
    example: "sell if it drops 15% in 24h",
    asks: "only_price",
    pattern: regex(
      String.raw`(?<=%\s*)(?:in|within|trong(?: vong)?)\s+(?:less than\s+)?(?:(?:an?|one|mot|\d)\s*(?:days?|ngay)|(?:an?|one|mot|${NUMBER})\s*(?:hours?|h|m|min(?:ute)?s?|gio|phut|tieng))\b(?!\s+toi\b)`,
      String.raw`|(?<=\b(?:stays?|closes?|below|under|above|duoi|tren)\b(?:(?![,.;]).)*)(?:for|trong)\s+(?:an?|one|mot|${NUMBER})\s*(?:days?|hours?|h|min(?:ute)?s?|ngay|gio|phut|tieng)\b(?=[^.;]*\b(?:sell|ban|cat|chot)\b)`,
      String.raw`|(?<=\b(?:stays?|closes?|below|under|above|duoi|tren)\b(?:(?![,.;]).)*)(?:for|trong)\s+(?:more than|at least|over|hon|it nhat)\s+(?:an?|one|mot|${NUMBER})\s*(?:days?|hours?|h|min(?:ute)?s?|ngay|gio|phut|tieng)\b`,
      String.raw`|${NUMBER}\s*(?:days|ngay|hours|gio|phien)\s+(?:in a row|lien tiep|straight)\b|\bafter\s+(?:an?|${NUMBER})\s*(?:days?|weeks?|months?)\b`,
    ),
  },
  {
    // An order here is armed at once and stays armed. "Until tomorrow" is its end, and that is fine.
    name: "only on some days",
    example: "sell tomorrow if it is below 900",
    asks: "only_price",
    pattern: regex(
      String.raw`(?<!\b(?:until|till|through|by|before|den|toi|het|truoc)\s+(?:het\s+)?)\b(?:tomorrow|ngay mai)\b`,
      String.raw`|(?<!\bexpires? )\bon\s+(?:week(?:days|ends?)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b`,
    ),
  },
  {
    name: "a fall that lasts",
    example: "sell if it loses 900 and does not recover",
    asks: "only_price",
    pattern: regex(
      String.raw`\b(?:(?:do|does|did)(?:n['’]?t| not)|fails? to) (?:recover|bounce|reclaim|come back|go back)\b`,
      String.raw`|\b(?:ma|van) (?:van )?(?:chua|khong) (?:len|hoi|bat|quay) lai\b`,
    ),
  },
  {
    // How much that is depends on a cost that the plan does not know.
    name: "only the cost",
    example: "take out my initial at 1300",
    asks: "no_share",
    pattern: regex(
      String.raw`\b(?:take|pull|get|sell) (?:out |back )?(?:my |the )?(?:initials?|principal|cost)\b(?! basis)`,
      String.raw`|\b(?:chot|rut|thu hoi|lay lai|ban)(?: lai)? (?:goc|von)\b`,
    ),
  },
  {
    name: "one thing after another",
    example: "sell if it drops 15% after hitting 1300",
    asks: "only_price",
    pattern: regex(
      String.raw`\b(?:after|sau khi)\s+(?:it\s+|no\s+|gia\s+)?(?:hitting|reaching|touching|hits|rose|rises|fell|cham|len|dat|tang)\b\s*(?:to\s+)?\$?${NUMBER}\s*%?`,
      // "Once it hits 1300, trail 10%". "Then trail the rest" is a second exit, and that is fine.
      String.raw`|\b(?:once|when|after|if|khi|neu)\s[^,.;]*?${NUMBER}\s*%?\s*,?\s*(?:then\s+|thi\s+)?(?:start\s+)?(?:trail(?:ing)?|bam (?:dinh|theo))\b(?!\s+the\b)`,
      String.raw`|\b(?:move|raise|lift|doi|keo|nang)\s+(?:the |my )?(?:stop|sl|cat lo|lo)(?:[- ]?loss)?\b[^,.;]*`,
    ),
  },
  {
    name: "a second thought",
    example: "stop 900, sorry 800",
    asks: "no_exit",
    pattern: /\b(?:sorry|no wait|wait no|i mean|maybe|a nham|nham)\b/g,
  },
  {
    // "Sell at 850 or 900" are two levels, "drops 10-15%" is one that was not decided.
    name: "a range",
    example: "sell if it drops 10-15%",
    asks: "no_exit",
    pattern: regex(
      String.raw`(?<![\w.,$/])\$?${NUMBER}\s*%?\s*(?:-|to|den|toi)\s*${NUMBER}\s*%(?!\s*(?:now\b))`,
      String.raw`|(?<![\w.,$/-])\$?\d{3,}(?:[.,]\d+)?\s*-\s*\$?\d{3,}(?:[.,]\d+)?(?![\w/-])`,
      String.raw`|\b(?:between|(?:trong )?khoang tu|tu)\s+\$?${NUMBER}\s*%?\s*(?:-|and|to|den|toi|va)\s*\$?${NUMBER}\s*%?`,
    ),
  },
  {
    name: "other money",
    example: "stop 900 EUR",
    asks: "no_exit",
    pattern: regex(
      String.raw`[€£¥₫]\s*${NUMBER}|${NUMBER}\s*(?:[€£¥₫]|(?:eur|euros?|gbp|pounds?|vnd|trieu|ty|cu)\b)`,
    ),
  },
  {
    name: "how it is or was",
    example: "I'm up 40%",
    pattern: regex(
      String.raw`\b(?:held|owned|holding)\s+(?:it\s+|them\s+)?for\s+(?:an?|${NUMBER})\s*(?:days?|weeks?|months?|years?)\b|`,
      String.raw`\b(?:i['’]?m|i am|already|currently|right now|yesterday|last (?:night|week|month|year)|it (?:was|fell|rose)|dang|hom qua|(?:tuan|thang|nam) truoc|hien tai|luc nay|gia (?:zec )?(?:bay gio|hien gio)|price (?:is )?now|now|(?:zec|price) is at)\b`,
      String.raw`(?:(?![,.;](?:\s|$)|\b(?:sell|stop|if|when|sl|tp|target|khi|neu|thi|ban|cat|chot|giu|hold|have|and|va)\b).)*?`,
      String.raw`\$?(?<![\w.,/])${NUMBER}(?![\d.,]*\d|k|\s*(?:zec|zcash))\s*(?:%|${MONEY})?`,
    ),
  },
  {
    name: "another job",
    example: "alert me at 900",
    pattern: regex(
      String.raw`\b(?:alert|notify|remind|ping|tell|short|(?:re)?buy|back in|(?:bao|nhac) (?:toi|minh|em|cho)|gom|mua|bat day)\b`,
      String.raw`(?:(?![,.;](?:\s|$)|\b(?:sell|stop|ban|cat|chot|sl|tp)\b).)*?`,
      String.raw`\$?(?<![\w.,/])${NUMBER}(?![\d.,]*\d|k|\s*(?:zec|zcash))\s*(?:%|${MONEY})?`,
    ),
  },
  {
    name: "other dollars",
    example: "12 ZEC worth $12,000",
    pattern: regex(
      String.raw`(?<!\b(?:is|are|it['’]s) )\b(?:worth|tri gia)\s+\$?\s*${NUMBER}\s*${MONEY}?`,
      String.raw`|(?<=(?:zec|zcash)\s*)\((?:now\s+)?\$?\s*${NUMBER}\s*${MONEY}?\)`,
      String.raw`|(?<=(?:zec|zcash)\s+(?:and|va)\s+)${NUMBER}\s*${MONEY}`,
      String.raw`|\$?\s*${NUMBER}\s*${MONEY}?\s+(?:total|in all|in total|tong cong)\b`,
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
      /\b(?:keep|hold|leave|giu)(?: lai)? (?:the )?(?:rest|remaining|remainder|other half|phan con lai|nua con lai|con lai|nua kia)\b|\b(?:(?:phan |nua )?con lai (?:thi )?(?:(?:toi|minh|em) )?(?:van )?(?:giu|de)|(?:the )?rest (?:stays|is kept|runs|i (?:keep|hold)))\b/g,
  },
  {
    // This page sells at the market, so the limit has nothing to say.
    name: "a limit beside a stop",
    example: "stop 900, limit 890",
    pattern: regex(
      String.raw`(?<=\b(?:stop(?:[- ]?loss)?|sl|cat lo|(?:take[- ]?)?profit|tp|chot loi)\s*(?:trigger\s*)?(?:at|o|:)?\s*\$?${NUMBER}\s*${MONEY}?\s*[,/]?\s*(?:and\s+|with\s+(?:a\s+)?)?)`,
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

/** "Do not sell under 900" must never sell at 900. "Not until" and "not unless" do mean a level. */
const SELLING = new RegExp(
  String.raw`^\s+(?:(?:to|ever|want|going|the|my|any|duoc|muon|co|nen|lenh|dat)\s+)*(?:sell(?:ing)?|stop(?:[- ]?loss)?|take[- ]?profit|sl|tp|ban|cat(?: lo)?|chot(?: loi)?|(?:go )?(?:below|under)|(?:lower|less) than|above|over(?! ${NUMBER}\s*%)|duoi|thap hon)\b` +
    String.raw`(?!(?:(?![,.;](?:\s|$)).)*\b(?:until|till|unless|except|before|tru khi|(?:cho |cho toi |cho den )khi|truoc khi)\b)` +
    until("but|and|nhung|va|ma"),
);

/** "No stop on 5 of them" is about a part, and that part is not in the plan. */
const PART_OF_IT = new RegExp(String.raw`${NUMBER}\s+of\s+(?:them|it|those|my)\b`);

/** Takes these figures out of the sentence. */
export function ignore(text: Text): { named: (name: Ignored) => Word[]; asks: Problem[] } {
  const found = IGNORED.map((rule) => {
    const words = [...text.folded.matchAll(rule.pattern)].map((match): Word => {
      const figure = match.groups?.figure ?? match[0];
      const end = match.index + match[0].length;
      return { start: end - figure.length, end, text: figure };
    });
    return { rule: rule as Rule, words };
  });
  const asks = found.flatMap(({ rule, words }) => (rule.asks && words.length ? [rule.asks] : []));
  for (const { words } of found) words.forEach(text.claim);
  for (const not of text.find(NOT)) {
    const selling = SELLING.exec(text.after(not.end));
    if (!selling) continue;
    text.claim({ start: not.start, end: not.end + selling[0].length });
    if (PART_OF_IT.test(selling[0])) asks.push("no_share");
  }
  return {
    named: (name) => found.find(({ rule }) => rule.name === name)!.words,
    asks,
  };
}
