import {
  DEFAULT_DAYS,
  MAX_DAYS,
  MOST_EXITS,
  MOST_PERCENT,
  type Exit,
  type Level,
  type Plan,
} from "./plan";
import { readUntil } from "./until";

/**
 * Reads a plan out of a sentence, in English or Vietnamese, on the reader's own device.
 *
 * There is deliberately no AI service here: sending the sentence to one would hand a third party
 * the exact price the app promises to keep private.
 */

export type SpanKind = "amount" | "level" | "share" | "into" | "days" | "address" | "trailing";
export interface Span {
  kind: SpanKind;
  start: number;
  end: number;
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

/** Letters keep their length when accents are dropped, so every index still points at the original. */
export function fold(text: string): string {
  let out = "";
  for (const char of text) {
    if (char === "đ" || char === "Đ") {
      out += "d";
      continue;
    }
    const plain = char
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    out +=
      plain.length === char.length
        ? plain
        : char.toLowerCase().slice(0, char.length).padEnd(char.length, " ");
  }
  return out;
}

const NUMBER = String.raw`\d+(?:[.,]\d+)*`;

/**
 * "1,250.5", "1.250,5", "0,5" and "1.250" all mean what their writer meant. "4.312" can be four or
 * four thousand; `near` is the size to expect and settles it.
 */
export function readNumber(raw: string, near: number | null = null): number {
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const group = decimal === "." ? /,/g : /\./g;
    return Number(raw.replace(group, "").replace(decimal, "."));
  }
  const mark = lastDot >= 0 ? "." : lastComma >= 0 ? "," : "";
  if (!mark) return Number(raw);
  const parts = raw.split(mark);
  if (parts.length > 2) return Number(parts.join(""));
  const small = Number(parts.join("."));
  if (parts[1].length !== 3 || parts[0] === "0" || parts[0].length > 3) return small;
  const large = Number(parts.join(""));
  if (near === null) return large;
  const off = (value: number) => Math.abs(Math.log(value / near));
  return off(small) < off(large) ? small : large;
}

const MONEY = String.raw`(?:\$|usdt|usdc|usd|dollars?|do la|dola|do)`;
/** "goes from 1000 to 900" is about 900. */
const MOVE_START = new RegExp(
  String.raw`(?<=\b(?:price|gia|goes?|moves?|falls?|drops?|dips?|crashes|rises?|climbs?|giam|rot|roi|tut|tang|di|xuong|len) (?:down |up )?)` +
    String.raw`(?:from|tu)\s+\$?\s*${NUMBER}\s*${MONEY}?\s*(?=(?:down |up )?(?:to|xuong|con|den|toi|len|ve)\b)`,
  "g",
);
/** "100 USD of ZEC" says how much, in a way that cannot be sold exactly. */
const DOLLARS_OF = new RegExp(
  String.raw`(?:\$\s*${NUMBER}|(?<![\w.,$/])${NUMBER}\s*${MONEY})\s*(?:worth\b|(?:of\s+|tien\s+)?(?:my\s+)?(?:zec|zcash)\b)`,
  "g",
);
/** "if BTC drops 10%" and "every 5% down" ask for things this page cannot do. */
const BEYOND = new RegExp(
  String.raw`(?<!\b(?:on|to|into|via|tren|sang|qua) )\b(?:btc|bitcoin|eth|ethereum|bnb|sol|solana|xmr|monero|market ?cap|volume|dominance|von hoa|khoi luong)(?:['’]s)?\s+(?:price\s+|gia\s+)?` +
    String.raw`(?:is\s+|goes?\s+)?(?:drops?|falls?|dips?|loses|crash(?:es)?|tanks?|plunges?|plummets?|slides?|sinks?|slips?|tumbles?|declines?|jumps?|soars?|surges?|spikes?|rallies|moves?|rises?|climbs?|gains?|doubles|triples|hits?|reach(?:es)?|breaks?|down|up|below|under|above|over|at|giam|rot|roi|tut|tang|len|xuong|cham|duoi|tren|ve)\b` +
    String.raw`(?:(?![,.;](?:\s|$)|\b(?:but|and|or|nhung|va|hoac)\b).)*` +
    String.raw`|\b(?:every|each) time (?:it|zec|the price)\b[^,.;]*|\bmoi (?:lan|khi) (?:no |zec |gia )?(?:giam|tang|rot|roi|len|xuong)\b[^,.;]*` +
    String.raw`|\b(?:every|each|moi)\s+${NUMBER}\s*%(?:\s*(?:down|up|drop|giam|tang))?`,
  "g",
);
/** "bought at 800" is no stop at 800, and "buy back at 700" is not something this page does. */
const BOUGHT = new RegExp(
  String.raw`\b(?:bought|purchased|buy|entry|entered|cost basis|paid|mua|gia von)\b` +
    String.raw`(?:(?![,.;](?:\s|$)|\b(?:sell|stop|if|when|drops?|falls?|sl|tp|take|target|khi|neu|ban|giam|tang|cat|chot|loi|lai (?!${NUMBER})|lo)\b).)*?` +
    String.raw`\$?(?<![\w.,/])${NUMBER}(?![\d.,]*\d|\s*(?:zec|zcash|%))\s*${MONEY}?`,
  "g",
);
/** "if I lose $300" is about all of it, and the level it means depends on what else is in the plan. */
const LOSS = new RegExp(
  String.raw`(?:\bi\s+(?:lose|lost)|\bi['’]?m\s+down|\b(?:max(?:imum)?|total)\s+loss|\brisk|(?<!\b(?:cat|dung|chan) )\blo)` +
    String.raw`(?:\s+(?:of|over|more than|about|qua|hon|khoang|toi da))*\s*[:=]?\s*(?:\$\s*${NUMBER}k?|${NUMBER}\s*k?\s*${MONEY})(?!\s*%)`,
  "g",
);
/** "for two weeks", "trong một tháng". */
const COUNTS = ["a|an|one|mot", "two|hai", "three|ba", "four|bon", "five|nam", "six|sau"];
const SPOKEN_DAYS = new RegExp(
  String.raw`\b(?:for|within|next|trong(?: vong)?)\s+(?:the next\s+)?(${COUNTS.join("|")})\s+(days?|weeks?|months?|ngay|tuan|thang)\b(?!\s+nay\b)`,
);
const TARGETS =
  /\b(?:tp|take[- ]?profits?|targets?|chot loi|chot)\s*(?:at|o|:)?\s*\$?\d+(?:[.,]\d+)?%?(?:\s*\/\s*\$?\d+(?:[.,]\d+)?%?)+/g;
/** "15% below my entry" depends on a price that is nowhere in the sentence. */
const FROM_COST = new RegExp(
  String.raw`${NUMBER}\s*%\s*(?:below|under|above|over|from|off|of|down from|up from|so voi|duoi|tren|tu)\s+(?:my\s+|the\s+)?` +
    String.raw`(?:entry|cost|average|avg|buy(?:ing)?|purchase|gia (?:mua|von|vao))\b`,
  "g",
);
/** "12 ZEC at 1100, stop 900": without a word for selling, the first figure is what they cost. */
const HELD_AT = new RegExp(
  String.raw`^(?:(?!\b(?:sell|swap|exit|ban|chot|cat|thoat)\b).)*?\b(?:zec|zcash)\s+(?:at|@|o|gia)\s+(\$?\s*${NUMBER}(?:\s*${MONEY})?(?:\s+each)?)` +
    String.raw`(?=\s*[,;.]?\s+(?:with\s+|and\s+)?(?:a\s+)?(?:stop|sl|tp|take profit|target|cat lo|chot loi)\b)`,
);
/** "with 2% slippage", "fee under 1%". */
const FEES = new RegExp(
  String.raw`${NUMBER}\s*%\s*(?:max(?:imum)?\s+)?(?:slippage|fees?|truot gia|phi)\b` +
    String.raw`|\b(?:slippage|fees?|truot gia|phi)\s*(?:(?:of|under|below|at most|max|toi da|duoi)\s+|[:=<]\s*)*${NUMBER}\s*%`,
  "g",
);
/** "stop 900, limit 890" is one stop. This page sells at the market, so the limit has nothing to say. */
const LIMIT = new RegExp(
  String.raw`(?<=\b(?:stop(?:[- ]?loss)?|sl|cat lo|(?:take[- ]?)?profit|tp|chot loi)\s*(?:at|o|:)?\s*\$?${NUMBER}\s*${MONEY}?\s*[,/]?\s*(?:and\s+|with\s+(?:a\s+)?)?)` +
    String.raw`limit\s*(?:price\s*)?(?:at|of|:)?\s*\$?${NUMBER}(?![\d.,]*\d|\s*%)`,
  "g",
);
/** "when it doubles", "at 2x". Not "2x leverage" or "2x my entry". */
const TIMES =
  /\b(?:(doubles|gap doi|nhan doi)|(triples|gap ba|nhan ba))\b|(?<=\b(?:at|to|hits?|reach(?:es)?|goes|does|up|tang|len)\s+)(?:(2x|x2)|(3x|x3))\b(?!\s*(?:lev|long|margin|don bay))(?!\s+(?:my|the|gia|so)\s+(?:entry|cost|buy|purchase|von|mua|voi))/g;
/** "a quarter each at 950, 900, 850" is a quarter at every one of them. */
const EACH_BEFORE = /\b(?:each(?: time)?|every time|moi (?:lan|muc|nac|gia)(?: ban)?)\s*$/;
const EACH_AFTER = /^\s*(?:each|apiece|every time|moi (?:lan|muc|nac|gia))\b/;
/** "sell half and keep the rest" sells half. */
const KEEP_REST =
  /\b(?:keep|hold|leave|giu)(?: lai)? (?:the )?(?:rest|remaining|remainder|other half|phan con lai|nua con lai|con lai|nua kia)\b/g;
/** What may stand between "sell" and how much. */
const ABOUT =
  /^\s*(?:lai\s*)?(?:only|just|at least|at most|up to|no more than|about|around|chi|khoang|toi da|it nhat)?\s*$/;
/** Words that can say by how much the price moves. "Stop 100" cannot. */
const MOVES =
  /^(?:tanks?|plunges?|plummets?|slides?|sinks?|slips?|tumbles?|declines?|decreases?|jumps?|soars?|surges?|spikes?|rall(?:y|ies)|increases?|drops?|falls?|fell|dips?|loses?|lose|down|rises?|climbs?|gains?|up|giam|rot|roi|tut|sut|ha|mat|tang|len)$/;
const ENGLISH_MOVES = /^(?!(?:giam|rot|roi|tut|sut|ha|mat|tang|len)$)/;
/** "at 10% profit", "10% loss". Not "stop 10% profit 20%", where the word starts the next level. */
const RESULT = /^\s*(?:of\s+)?(profit|gain|loss|loi|lai|lo)\b(?!\s*(?:at|o|:)?\s*[-+$]?\d)/;
const RESULT_WORDS = new Set(["profit", "gain", "loss", "lời", "lãi", "lỗ", "loi", "lo"]);
const OF_PRICE =
  /^\s*(?:of\s+)?(?:the\s+|its\s+)?(?:(?:current|today['’]?s|present|market)\s+)*(?:price|value|gia(?:\s+hien\s+tai)?)\b/;
const LOST =
  /\b(?:tanks?|plunges?|plummets?|slides?|sinks?|slips?|tumbles?|declines?|decreases?|drops?|falls?|loses?|lose|lost|down|giam|rot|roi|tut|sut|mat)\s+(?:by |about |over |more than |hon |qua |khoang )*$/;
/** Words for something that happens to the price, unlike "cắt lỗ 15%", which names a level. */
const EVENT =
  /(?<!\b(?:cat|chot|dung) )\b(?:giam|rot|roi|tut|sut|ha|gay|mat|sap|thung|xuong|duoi|con|tang|len|tren|vuot|cham|dat|ve|toi|den|lai|loi|gia)\s*(?:(?:them|khoang|qua|hon|muc)\s*)?\$?$/;
const cents = (value: number) => Math.round(value * 100) / 100;

/** "do not sell under 900" must never sell at 900. "Not until" and "not unless" do mean a level. */
const NOT_SELL = new RegExp(
  String.raw`\b(?:don['’]?t|not|never|khong|dung)\s+(?:to\s+|ever\s+|duoc\s+)?(?:sell|ban)\b` +
    String.raw`(?!(?:(?![,.;](?:\s|$)).)*\b(?:until|till|unless|except|before|tru khi|(?:cho |cho toi |cho den )khi|truoc khi)\b)` +
    String.raw`(?:(?![,.;](?:\s|$)|\b(?:but|and|nhung|va|ma)\b).)*`,
  "g",
);

/**
 * Without its accents "rồi" (then) is spelled like "rơi" (falls), and "đặt" (place) like "đạt"
 * (reaches). An accented word therefore has to carry the right accents to count. An unaccented one
 * counts only when the whole sentence is Vietnamese typed without accents.
 */
interface Lexicon {
  pattern: RegExp;
  accents: Record<string, string[]>;
  /** Needs its accents even in a sentence typed without any, because English uses the bare word. */
  strict?: string[];
}

const FALL: Lexicon = {
  pattern:
    /\b(?:tanks?|plunges?|plummets?|slides?|sinks?|slips?|tumbles?|declines?|decreases?|drops?|falls?|fell|dips?|loses?|lose|down|below|under|(?:lower|less) than(?!\s*\$?[\d.,]+\s*%)|crash(?:es)?|stop(?:[- ]?loss)?|loss|risk|floor|sl\d?|trail(?:s|ing)?|giam|rot|roi|xuong|tut|sut|ha|gay|duoi|mat|sap|cat lo|lo|thung|san|con(?=\s+\$?\d))\b|(?<=\b(?:zec|zcash|price|gia)\s*(?:[/-]?\s*(?:usdt|usdc|usd)\s*)?)(?:<=?|≤)(?=\s*\$?\d[\d.,]*(?![\d.,]*\s*%))/,
  accents: {
    giam: ["giảm"],
    rot: ["rớt", "rọt"],
    roi: ["rơi"],
    xuong: ["xuống"],
    tut: ["tụt"],
    sut: ["sụt"],
    ha: ["hạ"],
    gay: ["gãy"],
    duoi: ["dưới"],
    mat: ["mất"],
    sap: ["sập"],
    "cat lo": ["cắt lỗ"],
    lo: ["lỗ"],
    thung: ["thủng"],
    san: ["sàn"],
    con: ["còn"],
  },
};
const RISE: Lexicon = {
  pattern:
    /\b(?:jumps?|soars?|surges?|spikes?|rall(?:y|ies)|increases?|rises?|climbs?|gains?|up|above|over|(?:higher|greater) than(?!\s*\$?[\d.,]+\s*%)|(?:take[- ]?)?profit(?=\s*(?:at|of|:)?\s*\$?\d)|take[- ]?profit|target|ceiling|tp\d?|pumps?|tang|len|tren|vuot|chot loi|chot(?=\s+[$+]?\d[\d.,]*(?![\d.,]|\s*(?:\/|zec|zcash)))|lai|loi)\b|(?<=\b(?:zec|zcash|price|gia)\s*(?:[/-]?\s*(?:usdt|usdc|usd)\s*)?)(?:>=?|≥)(?=\s*\$?\d[\d.,]*(?![\d.,]*\s*%))/,
  accents: {
    tang: ["tăng"],
    len: ["lên"],
    tren: ["trên"],
    vuot: ["vượt"],
    "chot loi": ["chốt lời"],
    chot: ["chốt"],
    lai: ["lãi"],
    loi: ["lời"],
  },
  strict: ["lai"],
};
/** Words that point at a price without saying from which side; the current price decides. */
const TOUCH: Lexicon = {
  pattern:
    /\b(?:reach(?:es)?|hits?|touch(?:es)?|breaks?|cross(?:es)?|past|at|price|levels?|gets? to|cham|dat|ve|toi|den|tai|gia|muc|o)\b/,
  accents: {
    cham: ["chạm"],
    dat: ["đạt"],
    ve: ["về"],
    toi: ["tới"],
    den: ["đến"],
    tai: ["tại"],
    gia: ["giá"],
    muc: ["mức"],
    o: ["ở"],
  },
};
const TRAIL: Lexicon = {
  pattern:
    /\b(?:trail(?:s|ing)?|from (?:the |its )?(?:top|peak|high(?:est)?)|below (?:the |its )?(?:top|peak|high)|follow(?:s|ing)?(?: (?:it|the price))?(?: up)?|tu dinh|so voi dinh|bam (?:theo )?(?:gia|dinh)|theo (?:gia|dinh)|duoi theo|(?<=\b(?:cat lo|dung lo) )dong)\b/,
  accents: {
    // What Vietnamese exchanges call a trailing stop.
    dong: ["động"],
    "tu dinh": ["từ đỉnh"],
    "so voi dinh": ["so với đỉnh"],
    "theo gia": ["theo giá"],
    "theo dinh": ["theo đỉnh"],
    "bam theo gia": ["bám theo giá"],
    "bam theo dinh": ["bám theo đỉnh"],
    "bam gia": ["bám giá"],
    "bam dinh": ["bám đỉnh"],
    "duoi theo": ["đuổi theo"],
  },
};
const HALF: Lexicon = {
  pattern: /\b(?:half|mot nua|1\/2|nua)\b/,
  accents: { nua: ["nửa"], "mot nua": ["một nửa"] },
};
const THIRD: Lexicon = {
  pattern: /\b(?:a third|one third|1\/3|mot phan ba)\b/,
  accents: { "mot phan ba": ["một phần ba"] },
};
const QUARTER: Lexicon = {
  pattern: /\b(?:a quarter|one quarter|1\/4|mot phan tu)\b/,
  accents: { "mot phan tu": ["một phần tư"] },
};
const REST: Lexicon = {
  pattern:
    /\b(?:the rest|rest|remaining|the other half|other half|phan con lai|nua con lai|con lai|nua kia|not)\b/,
  accents: {
    "phan con lai": ["phần còn lại"],
    "nua con lai": ["nửa còn lại"],
    "con lai": ["còn lại"],
    "nua kia": ["nửa kia"],
    not: ["nốt"],
  },
  strict: ["not"],
};
const SELL: Lexicon = {
  pattern:
    /\b(?:sell|swap|exit|move|convert|turn|cash out|dump|liquidate|unload|offload|keep|ban|doi|thoat|chuyen|rut|xa|chot|giu)\b/,
  accents: {
    ban: ["bán"],
    doi: ["đổi"],
    thoat: ["thoát"],
    chuyen: ["chuyển"],
    rut: ["rút"],
    xa: ["xả"],
    chot: ["chốt"],
    giu: ["giữ"],
  },
};
const KEEP: Lexicon = {
  pattern: /\b(?:keep|hold|giu lai|giu)\b/,
  accents: { giu: ["giữ"], "giu lai": ["giữ lại"] },
};
const CUT: Lexicon = {
  pattern:
    /(?:[;.!?](?=\s|$)|,(?=\s)|\n|\b(?:and|then|but|or|va|roi|nhung|hoac|con(?!\s+(?:lai\b|\$?\d)))\b)/,
  accents: { va: ["và"], roi: ["rồi"], nhung: ["nhưng"], hoac: ["hoặc"], con: ["còn"] },
};

const BARE_VIETNAMESE =
  /\b(?:giam|giu|neu|khi|thi|sang|duoi|tang|dinh|trong|ngay|toan bo|het|cat lo|chot)\b/;

interface Part {
  value: number;
  start: number;
  end: number;
}
interface Word {
  start: number;
  end: number;
  text: string;
}

class Text {
  readonly folded: string;
  private readonly raw: string;
  private readonly bareVietnamese: boolean;

  constructor(raw: string) {
    this.raw = raw.toLowerCase().length === raw.length ? raw.toLowerCase() : raw;
    this.folded = fold(raw);
    this.bareVietnamese = this.folded === this.raw && BARE_VIETNAMESE.test(this.folded);
  }

  find(lexicon: Lexicon): Word[] {
    const found: Word[] = [];
    for (const match of this.folded.matchAll(new RegExp(lexicon.pattern.source, "g"))) {
      const start = match.index;
      const end = start + match[0].length;
      const accented = lexicon.accents[match[0]];
      if (accented) {
        const raw = this.raw.slice(start, end);
        const bare = raw === match[0];
        if (
          bare
            ? !this.bareVietnamese || lexicon.strict?.includes(match[0])
            : !accented.includes(raw)
        )
          continue;
      }
      found.push({ start, end, text: match[0] });
    }
    return found;
  }
}

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Splits where one instruction ends and the next begins. */
function clauses(source: Text): Word[] {
  const text = source.folded;
  const out: Word[] = [];
  let from = 0;
  for (const cut of source.find(CUT)) {
    if (cut.start > from)
      out.push({ start: from, end: cut.start, text: text.slice(from, cut.start) });
    from = cut.end;
  }
  if (from < text.length) out.push({ start: from, end: text.length, text: text.slice(from) });
  return out;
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
  const { plan, spans } = readPlain(plain, price, now);
  return {
    plan,
    spans: spans.map((span) => ({
      ...span,
      start: places[span.start],
      end: places[span.end - 1] + 1,
    })),
  };
}

function readPlain(input: string, price: number | null, now: number): Reading {
  const source = new Text(input);
  const text = source.folded;
  const spans: Span[] = [];
  const taken: { start: number; end: number }[] = [];
  const claim = (start: number, end: number) => taken.push({ start, end });
  const free = (word: { start: number; end: number }) =>
    !taken.some((used) => overlaps(used, word));

  // An address first: its digits must never be read as an amount or a price.
  let address: string | null = null;
  const addressMatch = /0x[0-9a-f]{40}(?![0-9a-f])/.exec(text);
  if (addressMatch) {
    const end = addressMatch.index + 42;
    address = input.slice(addressMatch.index, end);
    spans.push({ kind: "address", start: addressMatch.index, end });
    claim(addressMatch.index, end);
  }

  // Wallets write "4.312 ZEC" for a little over four. "4,312 ZEC" is thousands, but not in Vietnamese.
  const vietnamese = /[à-ỹ]/i.test(input) || BARE_VIETNAMESE.test(text);
  const readAmount = (raw: string) =>
    readNumber(raw, raw.includes(".") || vietnamese ? 0.001 : null);
  // "12 ZEC", and "5 of my 12 ZEC". Which one is the whole is settled once the levels are known.
  const amounts: Part[] = [];
  let whole: Part | null = null;
  const pieces: Part[] = [];
  for (const match of text.matchAll(
    new RegExp(
      `(?<![\\w.,$/])(?:(\\d+)\\s+(?=\\d+\\s?/))?(${NUMBER})(?:\\s?/\\s?(\\d{1,3}))?\\s*(?:zec|zcash)\\b`,
      "g",
    ),
  )) {
    // "1/2 ZEC" is half a coin. Reading only the 2 would sell four times too much.
    const [, ones, top, under] = match;
    const value = Number(ones ?? 0) + readAmount(top) / Number(under ?? 1);
    if (!(value > 0 && value <= 1_000_000)) continue;
    const part = { value, start: match.index, end: match.index + match[0].length };
    claim(part.start, part.end);
    const of = new RegExp(
      `(?<![\\w.,$/])(${NUMBER})\\s*(?:(?:zec|zcash)\\s+)?(?:out of|of|trong|tren)\\s+(?:(?:my|the|tong|so)\\s+)*$`,
    ).exec(text.slice(0, part.start));
    if (of && !whole) {
      whole = part;
      const end = of.index + of[0].trimEnd().length;
      const at = amounts.findIndex((other) => other.start === of.index);
      if (at >= 0) amounts.splice(at, 1);
      else claim(of.index, end);
      pieces.push({ value: readAmount(of[1]), start: of.index, end: of.index + of[1].length });
    } else amounts.push(part);
  }

  // "until Friday", and then "15 thang 1" is a day and not fifteen months.
  let days = DEFAULT_DAYS;
  const until = readUntil(text, new Date(now));
  if (until && free(until)) {
    days = Math.min(MAX_DAYS, until.days);
    spans.push({ kind: "days", start: until.start, end: until.end });
    claim(until.start, until.end);
  }
  // "for 30 days", "trong 2 tuan".
  const spoken = SPOKEN_DAYS.exec(text);
  const daysMatch = new RegExp(
    `(?<![\\w.,$])(${NUMBER})\\s*(d|days?|weeks?|months?|h|hours?|ngay|tuan|thang|gio)\\b(?!\\s+nay\\b)`,
  ).exec(text);
  // "900đ" is money and not 900 days.
  if (
    daysMatch &&
    !spans.some((span) => span.kind === "days") &&
    !/đ$/i.test(input.slice(daysMatch.index, daysMatch.index + daysMatch[0].length))
  ) {
    const unit = daysMatch[2];
    const scales = { w: 7, tu: 7, m: 30, th: 30, h: 1 / 24, g: 1 / 24 };
    const [, scale] = Object.entries(scales).find(([start]) => unit.startsWith(start)) ?? ["", 1];
    const exact = readNumber(daysMatch[1]) * scale;
    const value = Math.ceil(exact);
    // "below 900 for an hour" is about the price and not about the plan.
    if (exact >= 0.5) {
      days = Math.min(MAX_DAYS, value);
      const end = daysMatch.index + daysMatch[0].length;
      spans.push({ kind: "days", start: daysMatch.index, end });
      claim(daysMatch.index, end);
    }
  }
  if (spoken && !spans.some((span) => span.kind === "days")) {
    const count = 1 + COUNTS.findIndex((names) => names.split("|").includes(spoken[1]));
    const unit = /^(?:w|tu)/.test(spoken[2]) ? 7 : /^(?:m|th)/.test(spoken[2]) ? 30 : 1;
    days = count * unit;
    const end = spoken.index + spoken[0].length;
    spans.push({ kind: "days", start: spoken.index, end });
    claim(spoken.index, end);
  }
  // Figures that are no level: where a move starts, ZEC counted in dollars, and what must not happen.
  const starts: number[] = [];
  for (const match of text.matchAll(MOVE_START)) {
    const end = match.index + match[0].length;
    claim(match.index, end);
    starts.push(end);
  }
  const bought = [...text.matchAll(BOUGHT)];
  const others = [DOLLARS_OF, NOT_SELL, BEYOND, FEES, KEEP_REST, LIMIT, LOSS, FROM_COST];
  for (const match of [...bought, ...others.flatMap((x) => [...text.matchAll(x)])]) {
    const said = input.slice(match.index, match.index + 4).toLowerCase();
    // "đừng" (do not) and "dùng" (use) are the same word without their accents.
    if (match[0].startsWith("dung") && said !== "đừng" && said !== "dung") continue;
    claim(match.index, match.index + match[0].length);
  }

  const cost = HELD_AT.exec(text);
  if (cost) claim(cost[0].length - cost[1].length, cost[0].length);

  let into: Plan["into"] = "USDT";
  // "800 usdt" is a price; only a token with no figure in front of it is what the reader receives.
  const priceless = text.replace(
    new RegExp(`${NUMBER}\\s*(?:usdt|usdc|usd|dollars?|do la|dola|do)\\b`, "g"),
    (match) => " ".repeat(match.length),
  );
  for (const match of priceless.matchAll(/\b(?:usdc|usdt|tether|dollars?|usd|do la|dola|do)\b/g)) {
    const raw = input.slice(match.index, match.index + match[0].length).toLowerCase();
    // "đô" is dollars; "đó", "độ" and the English "do" are not.
    if (/^do/.test(match[0]) && !/^(?:dollars?|đô(?: la)?|đôla|do la|dola)$/.test(raw)) continue;
    if (match[0] === "usdc") into = "USDC";
    spans.push({ kind: "into", start: match.index, end: match.index + match[0].length });
    break;
  }

  const trails = source.find(TRAIL);
  // "bám đỉnh 15%" names no direction, but a stop that follows the top sells on the way down.
  const falls = source.find(FALL);
  falls.push(...trails.filter((trail) => !falls.some((word) => overlaps(word, trail))));
  let rises = source.find(RISE).filter((word) => !trails.some((trail) => overlaps(trail, word)));
  const touches = source.find(TOUCH);
  const sells = source.find(SELL);
  const keeps = source.find(KEEP);

  // Levels: every percent or dollar figure, each owned by the nearest direction word before it.
  const figures: {
    word: Word;
    level: Level;
    start: number;
    end: number;
    as?: string;
    tail?: string;
  }[] = [];
  // "tp 1200/1300/1400" is a list of targets. "Stop 900/950" could be anything, so it is not read.
  const listing = text.replace(TARGETS, (list) => list.replaceAll("/", " "));
  for (const match of listing.matchAll(
    new RegExp(
      `(?<![\\w.,$/])([-+]?)(\\$?)\\s*(${NUMBER})(?!\\s?/\\s?\\d|[\\d.,]*\\d)\\s*(%|percent\\b|phan tram\\b|usdt\\b|usdc\\b|usd\\b|dollars?\\b|do la\\b|dola\\b|do\\b|k\\b|\\$)?|(\\$)\\s*(${NUMBER})(k\\b)?`,
      "g",
    ),
  )) {
    const start = match.index;
    const end = start + match[0].trimEnd().length;
    const word = { start, end, text: match[0] };
    if (!free(word)) continue;
    const raw = match[3] ?? match[6];
    const unit = match[4] ?? "";
    const relative = /^(?:%|percent|phan tram)$/.test(unit);
    const thousands = unit === "k" || match[7];
    const value = readNumber(raw, relative || thousands ? 1 : price) * (thousands ? 1000 : 1);
    if (!(value > 0)) continue;
    if (relative) {
      // "90% of the price" is ten percent down.
      // "loses 10% of its value" is ten percent down as well.
      const lost = LOST.test(text.slice(0, start));
      const share = lost ? null : OF_PRICE.exec(text.slice(end));
      if (share && value > 5 && value < 100) {
        const level = { unit: "percent", value: cents(100 - value) } as const;
        const word = { start, end: end + share[0].length, text: "-" };
        figures.push({ ...word, word, level, as: "-", tail: "%" });
        continue;
      }
      if (value <= MOST_PERCENT.rise)
        figures.push({ word, level: { unit: "percent", value }, start, end });
      continue;
    }
    // A bare number counts as a price only next to a direction word, so "2 wallets" stays text.
    const priced = Boolean(match[2] || match[5] || unit);
    const near = [...falls, ...rises, ...touches].some(
      (w) => w.end <= start && start - w.end <= 14,
    );
    // "@900", "-> 900", "900 stop", "900 thì bán".
    const marked =
      /(?:@|->|→|=>|=)\s*\$?$/.test(text.slice(0, start)) ||
      [...falls, ...rises, ...sells].some(
        (w) => w.start >= end && /^\s+(?:thi\s+)?$/.test(text.slice(end, w.start)),
      );
    const target = starts.some((from) => from < start && start - from <= 12);
    // "at 950, 900, 850": only the first stands next to a word that says what it is.
    const before = figures.at(-1);
    const listed =
      before?.level.unit === "price" &&
      /^\s*(?:,|;|\/|\band\b|\bor\b|\bva\b|\bhoac\b|\s)+$/.test(text.slice(before.end, start));
    // Half-typed figures are bare too: "drops 1" on its way to "drops 15%" is not a one-dollar stop.
    const likely = price === null || (value > price / 20 && value < price * 20);
    // "5% below 1000" and "drops 10% from 1000" are one level, not two.
    const percent = figures.at(-1)?.level.unit === "percent" ? figures.at(-1)! : null;
    const between = percent
      ? /^\s*(?:(below|under|duoi)|(above|over|tren)|(?:from|off|tu|so voi))\s*$/.exec(
          text.slice(percent.end, start),
        )
      : null;
    const move = [...falls, ...rises]
      .filter((w) => percent && w.end <= percent.start && percent.start - w.end <= 14)
      .sort((a, b) => b.end - a.end)[0];
    const based = between && (between[1] || between[2] || move);
    if (!(
      (priced || ((near || target || marked || based || listed) && likely)) &&
      value <= 1_000_000
    ))
      continue;
    if (percent && based) {
      const up = between[2] || (!between[1] && rises.includes(move));
      const level = cents(value * (1 + ((up ? 1 : -1) * percent.level.value) / 100));
      figures[figures.length - 1] = { ...percent, end, level: { unit: "price", value: level } };
      figures.at(-1)!.as = "";
      continue;
    }
    const trail = trails.find(
      (w) => w.end < start && /^\s*(?:by|of|stop)?\s*(?:of\s*)?$/.test(text.slice(w.end, start)),
    );
    if (trail && price !== null && value < price / 2) {
      const level = { unit: "percent", value: cents((value / price) * 100) } as const;
      figures.push({ word: { ...word, text: "-" }, level, start, end, as: "", tail: "%" });
      continue;
    }
    // "drops $100" is a hundred less than now, while "drops to 100" and "drops 900" name a price.
    const moves = [...falls, ...rises].find(
      (w) =>
        MOVES.test(w.text) &&
        w.end < start &&
        /^\s*(?:by|mat|them|khoang|about)?\s*$/.test(text.slice(w.end, start)),
    );
    if (moves && price !== null && value < price / 2) {
      const down = falls.includes(moves);
      const level = { unit: "price", value: cents(price + (down ? -value : value)) } as const;
      const from = moves.end + 1;
      const as = ENGLISH_MOVES.test(moves.text) ? "to " : down ? "còn " : "đến ";
      figures.push({ word: { ...word, start: from }, level, start: from, end, as });
    } else figures.push({ word, level: { unit: "price", value }, start, end });
  }

  for (const match of text.matchAll(TIMES)) {
    const [start, end] = [match.index, match.index + match[0].length];
    if (!free({ start, end })) continue;
    const typedAs = input.slice(start, end).toLowerCase();
    // "gấp đôi" is twice, "gặp đội" is meeting a team.
    if (/^(?:gap|nhan)/.test(match[0]) && !/^(?:gấp|gap|nhân|nhan) (?:đôi|doi|ba)$/.test(typedAs))
      continue;
    const level = { unit: "percent", value: match[1] || match[3] ? 100 : 200 } as const;
    const rising = /\b(?:up|tang|len)\s+$/.test(text.slice(0, start));
    const as = rising ? "" : /^(?:gap|nhan)/.test(match[0]) ? "tăng " : "rises ";
    figures.push({ word: { start, end, text: "+" }, level, start, end, as, tail: "%" });
  }
  figures.sort((a, b) => a.start - b.start);

  const parts = clauses(source);
  const clauseOf = (at: number) => parts.findIndex((part) => at >= part.start && at < part.end);

  // "Chốt 25%" is a target, but "chạm 1250 thì chốt 25%" sells a quarter there.
  const eventAt = (at: number) => EVENT.test(text.slice(0, at));
  rises = rises.filter((word) => {
    if (word.text !== "chot") return true;
    const own = figures.find((figure) => figure.start >= word.end && figure.start - word.end <= 2);
    if (own?.level.unit !== "percent") return true;
    const clause = clauseOf(word.start);
    const before = parts[clause - 1];
    const asked =
      before &&
      /\b(?:neu|khi)\b/.test(before.text) &&
      !sells.some((w) => clauseOf(w.start) === clause - 1);
    return !figures.some(
      (figure) =>
        figure !== own &&
        eventAt(figure.start) &&
        (clauseOf(figure.start) === clause || (asked && clauseOf(figure.start) === clause - 1)),
    );
  });

  type Draft = Exit & {
    start: number;
    end: number;
    as?: string;
    tail?: string;
    shareSpan?: { start: number; end: number };
    shareSet: boolean;
  };
  const drafts: Draft[] = [];
  const shares: {
    value: number | "rest";
    start: number;
    end: number;
    clause: number;
    used: boolean;
    /** Said of what stays, as in "keep half". */
    held?: boolean;
  }[] = [];
  const addShare = (words: Word[], said: number | "rest") => {
    for (const word of words) {
      if (!free(word) || shares.some((s) => overlaps(s, word))) continue;
      // "keep half" sells the other half.
      const held = keeps.some((k) => k.end <= word.start && word.start - k.end <= 3);
      const value = held && said !== "rest" ? 100 - said : said;
      shares.push({
        value,
        start: word.start,
        end: word.end,
        clause: clauseOf(word.start),
        used: false,
        held: held && said !== "rest",
      });
    }
  };
  addShare(source.find(REST), "rest");
  addShare(source.find(HALF), 50);
  addShare(source.find(THIRD), 33.33);
  addShare(source.find(QUARTER), 25);

  for (const figure of figures) {
    const clause = clauseOf(figure.start);
    const sign = figure.word.text.trim()[0];
    const before = (words: Word[]) =>
      Math.max(-1, ...words.filter((w) => w.end <= figure.start).map((w) => w.end));
    const after = (words: Word[]) => {
      const next = words.filter((w) => w.start >= figure.end && clauseOf(w.start) === clause);
      return next.length ? Math.min(...next.map((w) => w.start)) : Infinity;
    };
    const fallAt = before(falls);
    const riseAt = before(rises);
    const lead = Math.max(fallAt, riseAt);
    const inClause = lead >= 0 && clauseOf(lead - 1) === clause;

    // "sell 40%" is a share, not a level, when the figure follows a selling verb with no direction.
    if (figure.level.unit === "percent") {
      const lastSell = Math.max(
        -1,
        ...sells
          .filter((w) => w.end <= figure.start && clauseOf(w.start) === clause)
          .map((w) => w.end),
      );
      const closeSell =
        lastSell >= 0 &&
        figure.start - lastSell <= 6 &&
        lastSell > (inClause ? lead : -1) &&
        // "sell at 15% down" says where and not how much.
        !/\b(?:at|when|if|once|khi|neu|o|tai)\b/.test(text.slice(lastSell, figure.start));
      // "60% at -25%": the first figure is how much, the second is where.
      const next = figures.find((f) => f.start >= figure.end && clauseOf(f.start) === clause);
      const paired =
        !inClause &&
        next !== undefined &&
        (/\b(?:at|if|when|once|o|khi|neu|tai)\b/.test(text.slice(figure.end, next.start)) ||
          // "50% TP 1200".
          (next.level.unit === "price" &&
            /^\s*(?:tp\d?|sl\d?|take[- ]?profit|target|stop(?:[- ]?loss)?)\s*[@:]?\s*$/.test(
              text.slice(figure.end, next.start),
            )));
      if ((closeSell || paired) && figure.level.value <= 100 && sign !== "-" && sign !== "+") {
        const kept = keeps.some((w) => w.end === lastSell);
        shares.push({
          value: kept ? 100 - figure.level.value : figure.level.value,
          start: figure.start,
          end: figure.end,
          clause,
          used: false,
          held: kept,
        });
        continue;
      }
    }
    // "All of it" is a hundred percent too, so as a level it has to stand right behind a rise.
    const risen =
      sign === "+" ||
      rises.some((w) =>
        /^\s*(?:by|of|at|:|them|khoang|about)?\s*$/.test(
          w.end <= figure.start ? text.slice(w.end, figure.start) : "-",
        ),
      ) ||
      /^\s*(?:of\s+)?(?:profit|gain|loi|lai)\b/.test(text.slice(figure.end));
    if (figure.level.value === 100 && figure.level.unit === "percent" && !risen) continue;
    // "bought at 800, take profit 20%": of 800 or of today's price? Better to ask.
    const moved = [...falls, ...rises].some(
      (w) =>
        MOVES.test(w.text) &&
        /^\s*(?:by|about|khoang|another|them|more than|hon)?\s*$/.test(
          w.end <= figure.start ? text.slice(w.end, figure.start) : "-",
        ),
    );
    if (bought.length && figure.level.unit === "percent" && !moved) continue;

    const tail = figure.level.unit === "percent" ? RESULT.exec(text.slice(figure.end)) : null;
    const tailAt = figure.end + (tail ? tail[0].length - tail[1].length : 0);
    const tailWord = tail && input.slice(tailAt, tailAt + tail[1].length).toLowerCase();
    const result = tail && RESULT_WORDS.has(tailWord!) ? tail[1] : null;
    let side: Exit["side"] | null = null;
    if (sign === "-") side = "fall";
    else if (sign === "+") side = "rise";
    else if (result) side = /^(?:profit|gain|loi|lai)$/.test(result) ? "rise" : "fall";
    else if (inClause) side = fallAt > riseAt ? "fall" : "rise";
    else {
      const fallNext = after(falls);
      const riseNext = after(rises);
      if (fallNext !== Infinity || riseNext !== Infinity)
        side = fallNext < riseNext ? "fall" : "rise";
      else if (figure.level.unit === "price" && price !== null)
        side = figure.level.value < price ? "fall" : "rise";
      else if (lead >= 0) side = fallAt > riseAt ? "fall" : "rise";
      else if (figure.level.unit === "price") side = "fall";
    }
    if (!side) continue;
    if (figure.level.unit === "percent" && figure.level.value > MOST_PERCENT[side]) continue;
    drafts.push({
      side,
      level: figure.level,
      share: 100,
      trailing: false,
      start: figure.start,
      end: figure.end,
      as: figure.as,
      tail: figure.tail,
      shareSet: false,
    });
  }

  // Several amounts: the one that stands without a level is the whole, the others are pieces of it.
  const placed = (part: Part) => drafts.some((d) => clauseOf(d.start) === clauseOf(part.start));
  if (!whole && amounts.length === 1) whole = amounts[0];
  else if (!whole && amounts.length) {
    // The first one that stands alone is the whole. "keep 5 ZEC" or "only sell 3 ZEC" are pieces too.
    const alone = amounts.filter((part) => !placed(part));
    const verbs = alone
      .slice(1)
      .filter((part) =>
        sells.some((w) => w.end <= part.start && ABOUT.test(text.slice(w.end, part.start))),
      );
    const loose = alone.filter((part) => !verbs.includes(part));
    pieces.push(...amounts.filter(placed), ...verbs);
    const sum = pieces.reduce((total, part) => total + part.value, 0);
    const oneSide = drafts.every((d) => d.side === drafts[0].side);
    if (loose.length === 1 && loose[0].value >= sum - 1e-9) whole = loose[0];
    // "4 ZEC at 900 and 6 ZEC at 800" is 10 ZEC. Anything less clear is asked for again.
    else if (!loose.length && oneSide) whole = { ...pieces[0], value: sum };
  }
  // "sell 3 at 900 and 7 at 800", "at 900 sell 3".
  if (whole)
    for (const match of text.matchAll(
      new RegExp(
        `(?<![\\w.,$/%-])(${NUMBER})(?=\\s+(?:at|if|when|once|o|khi|neu|tai)\\b|(\\s*(?:$|[,.;](?:\\s|$)|\\s(?:and|then|va|roi)\\b)))`,
        "g",
      ),
    )) {
      const part = {
        value: readAmount(match[1]),
        start: match.index,
        end: match.index + match[0].length,
      };
      const clause = parts[clauseOf(part.start)];
      const lead = clause && text.slice(clause.start, part.start).trim();
      const sold = sells.some(
        (w) => clause && w.start >= clause.start && ABOUT.test(text.slice(w.end, part.start)),
      );
      const ends = match[2] !== undefined;
      const said = sold || (!lead && !ends);
      if (clause && said && free(part) && (ends || placed(part)) && part.value <= whole.value)
        if (!drafts.some((d) => overlaps(d, part))) pieces.push(part);
    }
  // "10 ZEC, sell $5000 worth at 900" is not all ten, and how much it is changes with the price.
  if (text.search(DOLLARS_OF) >= 0) whole = null;
  const amount = whole && Math.round(whole.value * 1e8) / 1e8;
  if (whole) {
    if (!pieces.some((part) => part.start === whole.start))
      spans.push({ kind: "amount", start: whole.start, end: whole.end });
    for (const part of pieces) {
      if (part.value > whole.value) continue;
      const held = keeps.some((k) => k.end <= part.start && part.start - k.end <= 3);
      const percent = Math.round((part.value / whole.value) * 10_000) / 100;
      shares.push({
        value: held ? 100 - percent : percent,
        start: part.start,
        end: part.end,
        clause: clauseOf(part.start),
        used: false,
        held,
      });
    }
  }
  // "keep 40%, sell the rest at 900": the rest is what is not kept.
  const stays = shares.findIndex((share) => share.held);
  const rest = shares.find((share) => share.value === "rest");
  if (stays >= 0 && rest) rest.value = shares.splice(stays, 1)[0].value;

  // A share belongs to the exit in its own clause, or to the nearest one after it.
  for (const share of shares) {
    const same = drafts.filter((d) => !d.shareSet && clauseOf(d.start) === share.clause);
    const ahead = drafts.filter((d) => !d.shareSet && d.start > share.start);
    const behind = drafts.filter((d) => !d.shareSet && d.end <= share.start).reverse();
    const target = same[0] ?? ahead[0] ?? behind[0];
    if (!target) continue;
    share.used = true;
    target.shareSet = true;
    target.shareSpan = { start: share.start, end: share.end };
    if (share.value === "rest") target.share = -1;
    else target.share = share.value;
    const each =
      EACH_AFTER.test(text.slice(share.end)) || EACH_BEFORE.test(text.slice(0, share.start));
    if (each && share.value !== "rest")
      for (const draft of drafts)
        if (!draft.shareSet) Object.assign(draft, { shareSet: true, share: share.value });
  }
  for (const side of ["fall", "rise"] as const) {
    const own = drafts.filter((d) => d.side === side);
    const spoken = own
      .filter((d) => d.shareSet && d.share > 0)
      .reduce((sum, d) => sum + d.share, 0);
    const open = own.filter((d) => d.share < 0 || !d.shareSet);
    // Several levels with no shares split evenly; whatever was not said for takes what is left.
    if (own.length > 1 || open.some((d) => d.share < 0))
      for (const draft of open)
        draft.share = Math.max(0, Math.round(((100 - spoken) / open.length) * 100) / 100);
    if (own.length === 1 && own[0].share < 0) own[0].share = 100;
  }

  // One more than a plan may have, so that the page can say so instead of leaving one out.
  const kept = drafts.filter((d) => d.share > 0).slice(0, MOST_EXITS + 1);
  for (const trail of trails) {
    const near = kept
      .filter((d) => d.side === "fall" && d.level.unit === "percent")
      .sort((a, b) => Math.abs(a.start - trail.start) - Math.abs(b.start - trail.start))[0];
    if (near && !near.trailing) {
      near.trailing = true;
      spans.push({
        kind: "trailing",
        start: trail.start,
        end: trail.end,
        exit: kept.indexOf(near),
      });
    }
  }
  for (const side of ["fall", "rise"] as const) {
    const own = kept.filter((d) => d.side === side);
    let left = 100;
    for (const draft of own) {
      draft.share = Math.min(draft.share, Math.max(0, left));
      left = Math.round((left - draft.share) * 100) / 100;
    }
  }

  const exits: Exit[] = [];
  for (const draft of kept) {
    if (draft.share <= 0) continue;
    const index = exits.length;
    exits.push({
      side: draft.side,
      level: draft.level,
      share: draft.share,
      trailing: draft.trailing,
    });
    const { start, end, as, tail } = draft;
    spans.push({
      kind: "level",
      start,
      end,
      exit: index,
      ...(as === undefined ? {} : { as, tail }),
    });
    if (draft.shareSpan) spans.push({ kind: "share", ...draft.shareSpan, exit: index });
  }

  spans.sort((a, b) => a.start - b.start);
  return { plan: { amount, exits, into, days, address }, spans };
}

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
