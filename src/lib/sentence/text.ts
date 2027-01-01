import { CUT, type Lexicon } from "./lexicon";

export interface Place {
  start: number;
  end: number;
}
export interface Word extends Place {
  text: string;
}

export const overlaps = (a: Place, b: Place) => a.start < b.end && b.start < a.end;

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

const BARE_VIETNAMESE =
  /\b(?:giam|giu|neu|khi|thi|sang|duoi|tang|dinh|trong|ngay|toan bo|het|cat lo|chot|thung|cham|ve \d+)\b/;

/** One sentence, and which of its words are spoken for. */
export class Text {
  /** Without accents and capitals, with every letter in its place. */
  readonly folded: string;
  readonly vietnamese: boolean;
  private readonly lower: string;
  /** Vietnamese typed without its accents. */
  private readonly bare: boolean;
  private readonly taken: Place[] = [];
  private parts: Word[] | null = null;

  constructor(readonly typed: string) {
    this.lower = typed.toLowerCase().length === typed.length ? typed.toLowerCase() : typed;
    this.folded = fold(typed);
    const known = BARE_VIETNAMESE.test(this.folded);
    this.bare = this.folded === this.lower && known;
    this.vietnamese = known || /[à-ỹ]/i.test(typed);
  }

  /** The words with their accents and without capitals. */
  said = ({ start, end }: Place) => this.lower.slice(start, end);
  before = (at: number) => this.folded.slice(0, at);
  after = (at: number) => this.folded.slice(at);
  between = (from: number, to: number) => this.folded.slice(from, to);

  /** A figure that was read, or is known to be none, is not read again. */
  claim = ({ start, end }: Place) => this.taken.push({ start, end });
  free = (place: Place) => !this.taken.some((used) => overlaps(used, place));

  find({ pattern, accents }: Lexicon): Word[] {
    return this.matches(pattern).filter((word) => {
      const entry = accents.get(word.text);
      if (!entry) return true;
      const said = this.said(word);
      return said === word.text ? this.bare && !entry.strict : entry.vi!.includes(said);
    });
  }
  matches = (pattern: RegExp): Word[] =>
    [...this.folded.matchAll(pattern)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
    }));

  /** The instructions the sentence is made of. */
  clauses(): Word[] {
    if (this.parts) return this.parts;
    const parts: Word[] = [];
    let from = 0;
    for (const { start, end } of [...this.find(CUT), { start: this.folded.length, end: 0 }]) {
      if (start > from) parts.push({ start: from, end: start, text: this.between(from, start) });
      from = end;
    }
    return (this.parts = parts);
  }
  clauseOf = (at: number) =>
    this.clauses().findIndex((clause) => at >= clause.start && at < clause.end);
}
