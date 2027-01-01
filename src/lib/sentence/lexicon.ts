import type { Exit } from "../plan";

/**
 * The words the reader knows, in English and in Vietnamese without its accents.
 *
 * Without its accents "rồi" (then) is spelled like "rơi" (falls), and "đặt" (place) like "đạt"
 * (reaches). An accented word therefore has to carry the right accents to count. An unaccented one
 * counts only when the whole sentence is Vietnamese typed without accents.
 */
interface Entry {
  /** A pattern for the word. */
  word: string;
  /** How Vietnamese writes it. An English word has none. */
  vi?: string[];
  /** Needs its accents even in a sentence typed without any, because English uses the bare word. */
  strict?: true;
  /** Counts only in front of this. */
  next?: string;
  /** Counts only behind this. */
  after?: string;
}
interface Direction extends Entry {
  /** Can say by how much the price moves, as in "drops 10%". "Stop 10%" cannot. */
  moves?: true;
  /** Names a level, as "cắt lỗ" does, and not something that happens to the price. */
  names?: true;
}
export interface Lexicon {
  pattern: RegExp;
  accents: Map<string, Entry>;
}

const pattern = ({ word, next, after }: Entry) =>
  (after ? `(?<=${after})` : "") + word + (next ? `(?=${next})` : "");
const union = (entries: Entry[]) => entries.map(pattern).join("|");
function lexicon(entries: Entry[], more = ""): Lexicon {
  return {
    pattern: new RegExp(String.raw`\b(?:${union(entries)})\b${more}`, "g"),
    accents: new Map(entries.filter((entry) => entry.vi).map((entry) => [entry.word, entry])),
  };
}
const english = (words: string): Entry => ({ word: words });
const vi = (word: string, ...written: string[]): Entry => ({ word, vi: written });

/** "ZEC/USDT < 900". */
const sign = (signs: string) =>
  String.raw`|(?<=\b(?:zec|zcash|price|gia|if|when|khi|neu)\s*(?:[/-]?\s*(?:usdt|usdc|usd)\s*)?)${signs}(?=\s*\$?\d[\d.,]*(?![\d.,]*\s*%))`;
const than = (words: string) => String.raw`(?:${words}) than(?!\s*\$?[\d.,]+\s*%)`;

const FALLS: Direction[] = [
  ...[
    "tanks?",
    "plunges?",
    "plummets?",
    "slides?",
    "sinks?",
    "slips?",
    "tumbles?",
    "declines?",
    "decreases?",
    "drops?",
    "falls?",
    "fell",
    "fallen",
    "falling",
    "dropping",
    "dropped",
    "dumps",
    "dumped",
    "nukes?",
    "bleeds?",
    "dips?",
    "loses?",
    "lose",
    "down",
  ].map((word) => ({ word, moves: true as const })),
  { word: "below" },
  { word: "under" },
  { word: than("lower|less") },
  { word: "crash(?:es)?" },
  { word: "stop(?:[- ]?loss)?", names: true },
  { word: "loss(?:es)?", names: true },
  { word: "risk", names: true },
  { word: "floor", names: true },
  { word: "invalidation", names: true },
  { word: String.raw`sl\d?`, names: true },
  { word: "trail(?:s|ing)?", names: true },
  { word: "giam", vi: ["giảm"], moves: true },
  { word: "rot", vi: ["rớt", "rọt"], moves: true },
  { word: "roi", vi: ["rơi"], moves: true },
  { word: "tut", vi: ["tụt"], moves: true },
  { word: "sut", vi: ["sụt"], moves: true },
  { word: "ha", vi: ["hạ"], moves: true },
  { word: "mat", vi: ["mất"], moves: true },
  { word: "tuot", vi: ["tuột"], moves: true },
  { word: "am", vi: ["âm"], moves: true },
  // "Dump 25% if" sells a quarter, and "dump 25% thì" is a fall.
  { word: "dump", next: String.raw`\s+(?:\d[\d.,]*\s*%\s*thi|ve|xuong)\b` },
  { word: String.raw`dump(?!\s+(?:\d|it|all|half))`, after: String.raw`%\s*` },
  { word: "lower", after: String.raw`%\s*` },
  { word: "thap hon", vi: ["thấp hơn"], next: String.raw`\s+(?:hien tai\s+)?\d` },
  { word: "cat", vi: ["cắt"], next: String.raw`\s+\$?\d{2,}(?![\d.,]*\s*%)`, names: true },
  { word: "xuong", vi: ["xuống"] },
  { word: "gay", vi: ["gãy"] },
  { word: "duoi", vi: ["dưới"] },
  { word: "sap", vi: ["sập"] },
  { word: "thung", vi: ["thủng"] },
  { word: "con", vi: ["còn"], next: String.raw`\s+\$?\d` },
  { word: "cat lo", vi: ["cắt lỗ"], names: true },
  { word: "lo", vi: ["lỗ"], names: true },
  { word: "san", vi: ["sàn"], names: true },
];
const RISES: Direction[] = [
  ...["jumps?", "soars?", "surges?", "spikes?", "rall(?:y|ies)", "increases?", "rises?", "climbs?"]
    .concat("gains?", "up")
    .map((word) => ({ word, moves: true as const })),
  { word: "above" },
  { word: "over" },
  { word: than("higher|greater") },
  { word: "pumps?", moves: true },
  { word: "moons?" },
  { word: "rips", moves: true },
  { word: "higher", after: String.raw`%\s*` },
  { word: "cao hon", vi: ["cao hơn"], next: String.raw`\s+(?:hien tai\s+)?\d` },
  { word: "(?:take[- ]?)?profit", next: String.raw`\s*(?:at|of|:)?\s*\$?\d`, names: true },
  { word: "take[- ]?profit", names: true },
  { word: "target", names: true },
  { word: "ceiling", names: true },
  { word: String.raw`tp\d?`, names: true },
  { word: "tang", vi: ["tăng"], moves: true },
  { word: "len", vi: ["lên"], moves: true },
  { word: "duong", vi: ["dương"], strict: true, moves: true },
  { word: "tren", vi: ["trên"] },
  { word: "vuot", vi: ["vượt"] },
  { word: "lai", vi: ["lãi"], strict: true },
  { word: "loi", vi: ["lời"] },
  { word: "chot loi", vi: ["chốt lời"], names: true },
  { word: "chot lai", vi: ["chốt lãi"], names: true },
  {
    word: "chot",
    vi: ["chốt"],
    next: String.raw`\s+[$+]?\d[\d.,]*(?![\d.,]|\s*(?:\/|zec|zcash))`,
    names: true,
  },
];
const TOUCHES: Direction[] = [
  ...["reach(?:es)?", "hits?", "touch(?:es)?", "breaks?", "cross(?:es)?", "past", "at"].map(
    english,
  ),
  { word: "price", names: true },
  { word: "levels?", names: true },
  { word: "gets? to" },
  { word: "(?:back|down) to" },
  { word: "around" },
  { word: "min(?:imum)?(?: price)?", names: true },
  { word: "for", next: String.raw`\s+(?:at least\s+)?\$?\d`, names: true },
  { word: "(?:scale|ladder) out", names: true },
  { word: "limit sell|sell limit", names: true },
  { word: "cham", vi: ["chạm"] },
  { word: "dat", vi: ["đạt"] },
  { word: "ve", vi: ["về"] },
  { word: "toi", vi: ["tới"] },
  { word: "den", vi: ["đến"] },
  { word: "gia", vi: ["giá"] },
  { word: "tai", vi: ["tại"], names: true },
  { word: "muc", vi: ["mức"], names: true },
  { word: "o", vi: ["ở"], names: true },
];

export const FALL = lexicon(FALLS, sign("(?:<=?|≤)"));
export const RISE = lexicon(RISES, sign("(?:>=?|≥)"));
/** Words that point at a price without saying from which side; the current price decides. */
export const TOUCH = lexicon(TOUCHES);

const MOVING = [...FALLS, ...RISES].filter((entry) => entry.moves);
/** Words that can say by how much the price moves. "Stop 100" cannot. */
export const MOVES = new RegExp(`^(?:${union(MOVING)})$`);
export const ENGLISH = new RegExp(`^(?:${union(MOVING.filter((entry) => !entry.vi))})$`);
/** What may stand between such a word and how much: "drops by more than 10%", "giảm quá 100 đô". */
export const ROUGHLY = String.raw`\s*(?:(?:by|about|around|roughly|nearly|almost|another|a further|more than|over|above|at least|mat|them|di|duoc|khoang|tam|co|chung|hon|qua|tren|it nhat|toi thieu)\s+)*`;
/** "Loses 10% of its value". */
export const LOST = new RegExp(
  String.raw`\b(?:${union(FALLS.filter((entry) => entry.moves))}|lost)\s${ROUGHLY}$`,
);
/** "drops over 15%", "giảm trên 15%": behind another direction these say how far, and not which way. */
export const HOW_FAR = /^(?:over|above|up|below|under|tren|duoi|len|tang)$/;
/** Nothing falls over a price, so "drops over $100" is a distance as well. */
export const BEYOND_A_FALL = /^(?:over|above|tren)$/;

const HAPPENS = [...FALLS, ...RISES, ...TOUCHES].filter((entry) => !entry.names);
/** Words for something that happens to the price, unlike "cắt lỗ 15%", which names a level. */
export const EVENT = new RegExp(
  String.raw`(?<!\b(?:cat|chot|dung) )\b(?:${HAPPENS.filter((entry) => entry.vi)
    .map((entry) => entry.word)
    .join("|")})\s*(?:(?:them|khoang|qua|hon|muc)\s*)?\$?$`,
);
/** Everything a price can be said to do. */
export const ACTS = `${HAPPENS.map((entry) => entry.word).join("|")}|moves?|doubles|triples`;

export const TRAIL = lexicon([
  english("trail(?:s|ing)?|tsl"),
  english("(?:from|off) (?:the |its )?(?:top|peak|high(?:est)?)"),
  english("below (?:the |its )?(?:top|peak|high)"),
  english("follow(?:s|ing)?(?: (?:it|the price))?(?: up)?"),
  vi("tu dinh", "từ đỉnh"),
  vi("so voi dinh", "so với đỉnh"),
  vi("bam theo gia", "bám theo giá"),
  vi("bam theo dinh", "bám theo đỉnh"),
  vi("bam gia", "bám giá"),
  vi("bam dinh", "bám đỉnh"),
  vi("theo gia", "theo giá"),
  vi("theo dinh", "theo đỉnh"),
  vi("duoi theo", "đuổi theo"),
  // What Vietnamese exchanges call a trailing stop.
  { word: "dong", vi: ["động"], after: String.raw`\b(?:cat lo|dung lo) ` },
]);

export const REST = lexicon([
  english("the rest|rest|remaining|the other half|other half"),
  vi("phan con lai", "phần còn lại"),
  vi("nua con lai", "nửa còn lại"),
  vi("con lai", "còn lại"),
  vi("nua kia", "nửa kia"),
  { word: "not", vi: ["nốt"], strict: true },
]);
/** Parts of the ZEC, in percent. */
export const PARTS: [Lexicon, number][] = [
  [
    lexicon([
      english("half|1/2"),
      vi("mot nua", "một nửa"),
      vi("1 nua", "1 nửa"),
      vi("nua", "nửa"),
    ]),
    50,
  ],
  [lexicon([english("a third|one third|1/3"), vi("mot phan ba", "một phần ba")]), 33.33],
  [lexicon([english("a quarter|one quarter|1/4"), vi("mot phan tu", "một phần tư")]), 25],
  [lexicon([english("two thirds"), vi("hai phan ba", "hai phần ba")]), 66.67],
  [lexicon([english("three quarters"), vi("ba phan tu", "ba phần tư")]), 75],
  [lexicon([english("(?:a|one) fifth")]), 20],
  [lexicon([english("(?:a|one) tenth")]), 10],
];

const LEFT_OVER: Entry[] = [
  english("leave|(?:all|everything) but|except(?: for)?|excluding"),
  vi("chua lai", "chừa lại"),
  vi("de lai", "để lại"),
  vi("chua", "chừa"),
  { word: "tru", vi: ["trừ"], next: String.raw`\s+\d` },
];
export const KEEP = lexicon([
  ...LEFT_OVER,
  english("keep|hold"),
  vi("giu lai", "giữ lại"),
  vi("giu", "giữ"),
]);
export const SELL = lexicon([
  english(
    "sell|swap|exit|move|convert|turn|cash out|dump(?!\\s+\\d[\\d.,]*\\s*%\\s*thi\\b)|liquidate|unload|offload|keep",
  ),
  { word: "take", next: String.raw`\s+\d[\d.,]*\s*%?\s+off\b` },
  vi("ban", "bán"),
  vi("doi", "đổi"),
  { word: "cat", vi: ["cắt"], next: "(?! lo)" },
  { word: "cut", next: "(?! (?:my )?loss)" },
  vi("thoat", "thoát"),
  vi("chuyen", "chuyển"),
  vi("rut", "rút"),
  vi("xa", "xả"),
  vi("chot", "chốt"),
  vi("giu", "giữ"),
  ...LEFT_OVER,
]);
/** "Don't", "never", "đừng". */
export const NOT = lexicon([
  english("(?:do|does|did|would|wo|ca|should|must)n['’]?t|not|never|no|cannot|without|avoid"),
  english("cancel|remove|delete|ko|hok"),
  vi("khong", "không"),
  vi("dung", "đừng"),
  vi("chua", "chưa"),
  vi("hong", "hông", "hổng"),
  vi("huy", "hủy", "huỷ"),
  vi("bo", "bỏ"),
  english(String.raw`(?<!\d\s?)k`),
]);
/** Where one instruction ends and the next begins. */
export const CUT: Lexicon = {
  pattern:
    /(?:[;.!?](?=\s|$)|,(?=\s)|\n|\b(?:and|then|(?<!\b(?:all|everything) )but|or|va|roi|nhung|hoac|con(?!\s+(?:lai\b|\$?\d)))\b)/g,
  accents: new Map(
    [
      vi("va", "và"),
      vi("roi", "rồi"),
      vi("nhung", "nhưng"),
      vi("hoac", "hoặc"),
      vi("con", "còn"),
    ].map((entry) => [entry.word, entry]),
  ),
};

export type Side = Exit["side"];
