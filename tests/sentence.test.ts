import { describe, expect, it } from "vitest";
import { fold, means, readNumber, readSentence, rewrite, writeSentence } from "@/lib/sentence";
import { planSchema, type Exit } from "@/lib/plan";

const PRICE = 1038;
const read = (text: string) => readSentence(text, PRICE);
const short = (exits: Exit[]) =>
  exits.map(
    (x) =>
      `${x.side === "fall" ? "-" : "+"}${x.level.value}${x.level.unit === "percent" ? "%" : "$"}` +
      `${x.trailing ? "~" : ""}@${x.share}`,
  );

describe("reading a sentence", () => {
  const cases: [string, number | null, string[]][] = [
    ["Keep 12 ZEC, sell if it drops 15%", 12, ["-15%@100"]],
    ["Giữ 12 ZEC, giảm 15% thì đổi sang đô", 12, ["-15%@100"]],
    ["giu 12 zec, giam 15% thi doi sang usdt", 12, ["-15%@100"]],
    ["12 ZEC, stop at 880", 12, ["-880$@100"]],
    ["12 ZEC stop-loss $880", 12, ["-880$@100"]],
    ["12 ZEC cắt lỗ ở 880", 12, ["-880$@100"]],
    ["Đặt cắt lỗ 880 cho 12 ZEC", 12, ["-880$@100"]],
    ["0.5 ZEC trail 12%", 0.5, ["-12%~@100"]],
    ["0,5 ZEC, giảm 12% từ đỉnh thì bán", 0.5, ["-12%~@100"]],
    ["40 ZEC, bám theo giá, tụt 10% thì thoát", 40, ["-10%~@100"]],
    ["Sell half if it falls 10%, the rest at 20%", null, ["-10%@50", "-20%@50"]],
    ["Bán một nửa khi giảm 10%, nửa còn lại khi giảm 20%", null, ["-10%@50", "-20%@50"]],
    ["8 ZEC: stop at 900, take profit at 1300", 8, ["-900$@100", "+1300$@100"]],
    ["8 ZEC, dưới 900 thì cắt, lên 1.300 thì chốt", 8, ["-900$@100", "+1300$@100"]],
    ["8 ZEC, exit at 900 or 1300", 8, ["-900$@100", "+1300$@100"]],
    ["8 ZEC, chạm 900 hoặc 1300 thì bán", 8, ["-900$@100", "+1300$@100"]],
    ["ZEC về 850 thì bán 10 ZEC", 10, ["-850$@100"]],
    ["10 ZEC, giá còn 850 thì đổi sang USDC", 10, ["-850$@100"]],
    ["10 ZEC, rơi 8% rồi bán hết", 10, ["-8%@100"]],
    ["10 ZEC, roi 8% thi ban het", 10, ["-8%@100"]],
    ["10 ZEC, sell 40% at -10% and 60% at -25%", 10, ["-10%@40", "-25%@60"]],
    ["10 ZEC, sell 30% if it gains 20%", 10, ["+20%@30"]],
    ["10 ZEC, tăng 20% bán 30%", 10, ["+20%@30"]],
    ["10 ZEC, giảm 5%, 10%, 15%", 10, ["-5%@33.33", "-10%@33.33", "-15%@33.33"]],
    ["10 ZEC, keep half, sell if it drops 10%", 10, ["-10%@50"]],
    ["1,250.5 ZEC, floor $1.2k", 1250.5, ["-1200$@100"]],
    ["10 ZEC, -15%", 10, ["-15%@100"]],
    ["10 ZEC -15% +40%", 10, ["-15%@100", "+40%@100"]],
    ["hello", null, []],
    ["", null, []],
    ["12 ZEC", 12, []],
    ["I have 2 wallets and 12 ZEC", 12, []],
  ];
  it.each(cases)("%s", (text, amount, exits) => {
    const { plan } = read(text);
    expect(plan.amount).toBe(amount);
    expect(short(plan.exits)).toEqual(exits);
  });

  it("does not mistake one accented word for another", () => {
    expect(short(read("Đặt lệnh cho tôi, 5 ZEC, tôi đợi 20 ngày").plan.exits)).toEqual([]);
    expect(short(read("5 ZEC, do not sell at all").plan.exits)).toEqual([]);
    expect(read("Tôi có 5 ZEC, giảm 9% bán đó nhé").plan.into).toBe("USDT");
    expect(read("Tôi có 5 ZEC, giảm 9% bán đó nhé").spans.some((s) => s.kind === "into")).toBe(
      false,
    );
  });

  it("reads the token, the time and the address", () => {
    const address = "0x55d398326f99059fF775485246999027B3197955";
    const { plan, spans } = read(`12 ZEC, down 15%, into USDC for 2 weeks to ${address}`);
    expect(plan).toMatchObject({ into: "USDC", days: 14, address, amount: 12 });
    expect(spans.map((s) => s.kind)).toEqual(["amount", "level", "into", "days", "address"]);
    expect(read("12 ZEC giảm 15% trong 3 tháng").plan.days).toBe(90);
    expect(read("12 ZEC giảm 15% trong 900 ngày").plan.days).toBe(360);
    expect(read("sell at 800 usdt").spans.some((s) => s.kind === "into")).toBe(false);
  });

  it("never claims more than all of the ZEC on one side", () => {
    const { plan } = read("10 ZEC, sell 80% at -10%, sell 80% at -20%");
    expect(plan.exits.reduce((sum, x) => sum + x.share, 0)).toBeLessThanOrEqual(100);
  });

  it("points every span at the words it came from", () => {
    const text = "Giữ 12 ZEC, giảm 15% từ đỉnh thì đổi một nửa sang đô trong 30 ngày";
    const { spans } = read(text);
    expect(spans.map((s) => [s.kind, text.slice(s.start, s.end)])).toEqual([
      ["amount", "12 ZEC"],
      ["level", "15%"],
      ["trailing", "từ đỉnh"],
      ["share", "một nửa"],
      ["into", "đô"],
      ["days", "30 ngày"],
    ]);
  });

  it("shows no wild level while a figure is still being typed", () => {
    const full = "Keep 12 ZEC, sell if it drops 15%";
    for (let n = 1; n < full.length; n += 1) expect(read(full.slice(0, n)).plan.exits).toEqual([]);
    expect(read(full).plan.exits).toHaveLength(1);
  });

  it("reads accents typed as separate marks", () => {
    expect(short(read("Giữ 12 ZEC, giảm 15%".normalize("NFD")).plan.exits)).toEqual(["-15%@100"]);
  });

  it("survives arbitrary text without inventing an exit", () => {
    for (const text of [
      "%%%",
      "15",
      "$",
      "0x123",
      "ZEC ZEC 0 ZEC",
      "🪂 12 ZEC 🪂 -10%",
      "a".repeat(5000),
    ])
      expect(() => read(text)).not.toThrow();
    expect(read("🪂 12 ZEC 🪂 -10%").plan.amount).toBe(12);
  });
});

describe("numbers", () => {
  it.each([
    ["1,250.5", 1250.5],
    ["1.250,5", 1250.5],
    ["0,5", 0.5],
    ["0.125", 0.125],
    ["1.250", 1250],
    ["12.5", 12.5],
    ["1,000,000", 1000000],
  ])("%s", (raw, value) => expect(readNumber(raw)).toBe(value));

  it("folds without moving any index", () => {
    for (const text of ["Giữ một nửa, đổi sang đô", "İstanbul ẞ 🪂 đ"])
      expect(fold(text)).toHaveLength(text.length);
  });
});

describe("rewriting", () => {
  const change = (text: string, kind: string, value: number) => {
    const { spans } = read(text);
    return rewrite(
      text,
      spans.find((s) => s.kind === kind)!,
      value,
    );
  };
  it("puts a new number into the same words", () => {
    expect(change("Giữ 12 ZEC, giảm 15% thì đổi", "level", 18.26)).toBe(
      "Giữ 12 ZEC, giảm 18.3% thì đổi",
    );
    expect(change("Giữ 12 ZEC, giảm 15% thì đổi", "amount", 7.5)).toBe(
      "Giữ 7.5 ZEC, giảm 15% thì đổi",
    );
    expect(change("12 ZEC, floor $1.2k", "level", 905.4)).toBe("12 ZEC, floor $905");
    expect(change("12 ZEC, stop at 880", "level", 905.4)).toBe("12 ZEC, stop at 905");
  });
  it("reads back what it wrote", () => {
    for (const value of [1, 7.4, 33.3, 90]) {
      const next = change("Keep 12 ZEC, sell if it drops 15%", "level", value);
      expect(read(next).plan.exits[0].level.value).toBe(value);
    }
  });

  it("writes a plan back as words that read as the same plan", () => {
    const sentences = [
      "Keep 12 ZEC, sell if it drops 15%, into USDT",
      "12 ZEC, trail 12%, into USDC",
      "12 ZEC, sell half at -10%, the rest at -20%",
      "12.5 ZEC, stop 880, take profit 1300",
      "3 ZEC, sell if it rises 20%, into USDC",
      "12 ZEC, giảm 12% từ đỉnh thì bán sang USDT",
    ];
    for (const sentence of sentences) {
      const { plan } = read(sentence);
      expect(plan.exits.length).toBeGreaterThan(0);
      for (const locale of ["en", "vi"] as const) {
        const again = read(writeSentence(plan, locale)).plan;
        expect({ words: writeSentence(plan, locale), plan: again }).toEqual({
          words: writeSentence(plan, locale),
          plan,
        });
      }
    }
  });
});

describe("sentences that could cost money when misread", () => {
  it.each([
    ["1/2 ZEC, stop 880", 0.5],
    ["3 1/2 ZEC, stop 880", 3.5],
    ["12 1.5 ZEC, stop 880", 1.5],
    ["1/0 ZEC, stop 880", null],
  ])("%s", (text, amount) => {
    expect(readSentence(text, 1000).plan.amount).toBe(amount);
  });
  it("does not take a date for a price", () => {
    expect(readSentence("2 ZEC, stop 900 until 16/1", 1000).plan.exits).toHaveLength(1);
    expect(readSentence("2 ZEC, stop 900/950", 1000).plan.exits).toEqual([]);
  });
  it("writes back how long it watches", () => {
    const { plan } = readSentence("2 ZEC, stop 900, for 2 weeks", 1000);
    expect(writeSentence(plan, "en")).toBe("2 ZEC, stop 900, into USDT, for 14 days");
    expect(readSentence(writeSentence(plan, "vi"), 1000).plan).toEqual(plan);
  });
  it("knows when the owner's words still mean the armed plan", () => {
    const said = "Keep 12 ZEC, sell half at -10%, the rest at -20%";
    const { plan } = readSentence(said, 1000);
    expect(means(said, { ...plan, address: "0x1" }, 1000)).toBe(true);
    expect(means("Keep 12 ZEC, sell half at -10%", plan, 1000)).toBe(false);
    expect(means("", plan, 1000)).toBe(false);
    // The same words can turn into a target once the price has moved below the number.
    const level = readSentence("2 ZEC at 900", 1000).plan;
    expect(means("2 ZEC at 900", level, 1000)).toBe(true);
    expect(means("2 ZEC at 900", level, 800)).toBe(false);
  });
  it("survives 5,000 jumbled sentences", () => {
    const words =
      "12 1,250.5 0.5 1/2 ZEC stop at -10% 25% $880 880 half the rest trail take profit into USDC USDT sell if drops rises for 30 days giữ giảm tăng bán một nửa phần còn lại đổi sang trong 7 ngày chạm cắt lỗ chốt lời , . and % 1k 2k 0 -5 🙂 1e9".split(
        " ",
      );
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 5_000; round += 1) {
      const text = Array.from(
        { length: 1 + Math.floor(random() * 14) },
        () => words[Math.floor(random() * words.length)],
      ).join(" ");
      const { plan, spans } = readSentence(text, 1000);
      expect(planSchema.safeParse(plan).success, text).toBe(true);
      for (const span of spans) expect(span.end <= text.length && span.start < span.end).toBe(true);
    }
  });
});
