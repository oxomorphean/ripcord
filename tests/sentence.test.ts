import { describe, expect, it } from "vitest";
import {
  fold,
  means,
  readNumber,
  readSentence,
  rewrite,
  writeSentence,
  withAmount,
} from "@/lib/sentence";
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
    // A price can rise by more than it can fall.
    ["10 ZEC, sell if it rises 120%", 10, ["+120%@100"]],
    ["10 ZEC, take profit 100%", 10, ["+100%@100"]],
    ["10 ZEC, +150%", 10, ["+150%@100"]],
    ["10 ZEC, tăng 100% thì bán", 10, ["+100%@100"]],
    ["10 ZEC, sell 100% if it rises 100%", 10, ["+100%@100"]],
    ["10 ZEC, drops 120%", 10, []],
    ["10 ZEC, sell half when it doubles, the rest if it drops 20%", 10, ["+100%@50", "-20%@100"]],
    ["10 ZEC, sell if it triples", 10, ["+200%@100"]],
    ["10 ZEC, tăng gấp đôi thì bán một nửa", 10, ["+100%@50"]],
    // None of a list may be left out.
    [
      "10 ZEC, sell a quarter each at 950, 900, 850, 800",
      10,
      ["-950$@25", "-900$@25", "-850$@25", "-800$@25"],
    ],
    ["10 ZEC, stop at 950, 900, 850 and 800", 10, ["-950$@25", "-900$@25", "-850$@25", "-800$@25"]],
    [
      "10 ZEC, bán mỗi lần 1/4 ở 950, 900, 850, 800",
      10,
      ["-950$@25", "-900$@25", "-850$@25", "-800$@25"],
    ],
    [
      "10 ZEC, sell 25% each at 950, 900, 850, 800",
      10,
      ["-950$@25", "-900$@25", "-850$@25", "-800$@25"],
    ],
    [
      "10 ZEC, bán 1/4 mỗi mức 950, 900, 850, 800",
      10,
      ["-950$@25", "-900$@25", "-850$@25", "-800$@25"],
    ],
    ["10 ZEC, cắt ở mức 900", 10, ["-900$@100"]],
    // A word for up must never sell on the way down, and one nobody knows is asked about.
    ["10 ZEC, sell if it jumps 30%", 10, ["+30%@100"]],
    ["10 ZEC, sell if it soars 30%", 10, ["+30%@100"]],
    ["10 ZEC, sell if it surges past 1300", 10, ["+1300$@100"]],
    ["10 ZEC, sell if it spikes to 1300", 10, ["+1300$@100"]],
    ["10 ZEC, sell if it increases by 30%", 10, ["+30%@100"]],
    ["10 ZEC, sell if it wobbles 30%", 10, []],
    ["10 ZEC, sell if it tanks 10%", 10, ["-10%@100"]],
    ["10 ZEC, sell if it slides to 900", 10, ["-900$@100"]],
    ["10 ZEC, sell if it declines $100", 10, ["-938$@100"]],
    ["10 ZEC, sell if it breaks 900", 10, ["-900$@100"]],
    ["10 ZEC, sụt 10% thì bán", 10, ["-10%@100"]],
    ["10 ZEC, hạ 10% thì bán", 10, ["-10%@100"]],
    ["10 ZEC, gãy 900 thì bán", 10, ["-900$@100"]],
    ["10 ZEC, sell at 15% down", 10, ["-15%@100"]],
    ["10 ZEC, sell when 15% below today", 10, ["-15%@100"]],
    ["10 ZEC, tp 1200/1300, sl 900", 10, ["+1200$@50", "+1300$@50", "-900$@100"]],
    ["10 ZEC, chốt lời 20%/40%", 10, ["+20%@50", "+40%@50"]],
    ["10 ZEC, 50% TP 1200, 50% TP 1300, SL 900", 10, ["+1200$@50", "+1300$@50", "-900$@100"]],
    // What the ZEC cost is no target, and selling again and again is not something this page does.
    ["10 ZEC at $1100 each, stop 900", 10, ["-900$@100"]],
    ["10 ZEC at 1100, sl 900", 10, ["-900$@100"]],
    ["4 ZEC at 900 and 6 ZEC at 800", 10, ["-900$@40", "-800$@60"]],
    ["10 ZEC, sell 2 ZEC every time it drops 5%", 10, []],
    ["10 ZEC, cứ mỗi lần giảm 5% thì bán 2 ZEC", 10, []],
    ["10 ZEC, sell if lower than 900", 10, ["-900$@100"]],
    ["10 ZEC, sell if higher than 1300", 10, ["+1300$@100"]],
    ["10 ZEC, sell if ZEC/USDT < 900", 10, ["-900$@100"]],
    // Phones write a longer dash for a minus.
    ["10 ZEC, sell half at \u221210%, the rest at \u201320%", 10, ["-10%@50", "-20%@50"]],
    ["1 250 ZEC, stop 900", 1250, ["-900$@100"]],
    ["12 000 ZEC, stop 1 000", 12000, ["-1000$@100"]],
    ["10 ZEC, tp1 1200, tp2 1300, sl1 900", 10, ["+1200$@50", "+1300$@50", "-900$@100"]],
    // Only its owner knows what the ZEC cost, and this page watches nothing but the price.
    ["10 ZEC, stop loss 15% below entry", 10, []],
    ["10 ZEC, stop at 15% below my buy price", 10, []],
    ["10 ZEC, giảm 15% so với giá mua thì bán", 10, []],
    ["10 ZEC, sell if market cap drops 10%", 10, []],
    ["10 ZEC, stop at 15% below market", 10, ["-15%@100"]],
    ["10 ZEC, dump 25% if it drops 15%", 10, ["-15%@25"]],
    // "Chốt 25%" is a target by itself, and how much to sell once something else says when.
    ["10 ZEC, chốt 25%", 10, ["+25%@100"]],
    ["10 ZEC, cắt lỗ 15%, chốt 25%", 10, ["-15%@100", "+25%@100"]],
    ["10 ZEC cắt lỗ 15% chốt 25%", 10, ["-15%@100", "+25%@100"]],
    ["10 ZEC, chạm 1250 thì chốt 25%", 10, ["+1250$@25"]],
    ["10 ZEC, chốt 25% nếu chạm 1250", 10, ["+1250$@25"]],
    ["10 ZEC, nếu tăng 30%, chốt 50%", 10, ["+30%@50"]],
    ["10 ZEC, giảm 15% thì chốt 25%", 10, ["-15%@25"]],
    ["10 ZEC, chạm 870 thì chốt hết", 10, ["-870$@100"]],
    // Ten percent of the value lost is not a price at ten percent of it.
    ["10 ZEC, sell if it loses 10% of its value", 10, ["-10%@100"]],
    ["10 ZEC, mất 10% giá trị thì bán", 10, ["-10%@100"]],
    ["10 ZEC, sell if it drops to 90% of its price", 10, ["-10%@100"]],
    ["10 ZEC, tăng 30% bán một nửa, phần còn lại bám đỉnh 15%", 10, ["+30%@50", "-15%~@100"]],
    ["10 ZEC, bán khi giá từ 1000 xuống 900", 10, ["-900$@100"]],
    ["10 ZEC, sell when price goes from 1000 to 900", 10, ["-900$@100"]],
    ["10 ZEC, giữ lại 2 ZEC, bán phần còn lại nếu giảm 10%", 10, ["-10%@80"]],
    // The second figure of a stop-limit order is no second stop.
    ["10 ZEC, stop 900, limit 890", 10, ["-900$@100"]],
    ["10 ZEC, take profit 1300 limit 1290", 10, ["+1300$@100"]],
    ["10 ZEC, stop 900 / take profit 1300", 10, ["-900$@100", "+1300$@100"]],
    // Twice what was paid is not twice today's price, and a loss in dollars is not a price.
    ["10 ZEC, sell at 2x my entry", 10, []],
    ["10 ZEC, sell if I lose $300", 10, []],
    ["10 ZEC, max loss $300", 10, []],
    ["10 ZEC, lỗ 300 đô thì bán", 10, []],
    ["10 ZEC, sell if ZEC loses $100", 10, ["-938$@100"]],
    ["10 ZEC, max loss 15%", 10, ["-15%@100"]],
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
  it.each([
    ["don't sell under 900, 5 ZEC", []],
    ["5 ZEC, do not sell under 900", []],
    ["5 ZEC, never sell below $900.50", []],
    ["đừng bán dưới 900, 5 ZEC", []],
    ["dung ban duoi 900, 5 ZEC", []],
    ["5 ZEC sell at 1500 but don’t sell under 900", [1500]],
    ["5 ZEC không bán dưới 900, chốt lời 1500", [1500]],
    // These do name the moment to sell.
    ["5 ZEC, don't sell until it drops 10%", [10]],
    ["5 ZEC don't sell unless it falls to 900", [900]],
    ["5 ZEC, đừng bán trừ khi giảm 10%", [10]],
    ["12 ZEC đang có, dùng bán khi giảm 10%", [10]],
    ["don't let my 5 ZEC fall below 900", [900]],
    // Only where a move ends is a level.
    ["keep 5 ZEC and sell when price goes from 1000 to 900", [900]],
    ["5 ZEC sell if it falls from $1,060 to $900.50", [900.5]],
    ["5 ZEC bán khi giá giảm từ 1000 xuống 900", [900]],
  ])("reads what the owner meant: %s", (text, levels) => {
    const { plan } = readSentence(text, 1060);
    expect(plan.amount).toBe(text.startsWith("12") ? 12 : 5);
    expect(plan.exits.map((exit) => exit.level.value)).toEqual(levels);
  });
  it.each<[string, number | null, [string, number, number][]]>([
    ["sell 5 of my 10 ZEC at 900", 10, [["fall", 900, 50]]],
    ["bán 5 trong 10 ZEC khi giảm 10%", 10, [["fall", 10, 50]]],
    ["Keep 12 ZEC, sell 6 ZEC at -10%", 12, [["fall", 10, 50]]],
    [
      "10 ZEC, sell 4 ZEC at 900 and 6 ZEC at 800",
      10,
      [
        ["fall", 900, 40],
        ["fall", 800, 60],
      ],
    ],
    [
      "sell 4 ZEC at 900 and 6 ZEC at 800",
      10,
      [
        ["fall", 900, 40],
        ["fall", 800, 60],
      ],
    ],
    [
      "10 ZEC, sell 3 at 900 and 7 at 800",
      10,
      [
        ["fall", 900, 30],
        ["fall", 800, 70],
      ],
    ],
    ["keep 4 of my 10 ZEC, sell the rest at 900", 10, [["fall", 900, 60]]],
    ["10 ZEC, keep 40%, sell the rest at 900", 10, [["fall", 900, 60]]],
    // Two wholes, or none: better to ask than to guess.
    ["20 ZEC or 5 ZEC, stop 900", null, [["fall", 900, 100]]],
    ["I have 20 ZEC, keep 5 ZEC, stop 900", 20, [["fall", 900, 75]]],
    ["10 ZEC, stop at 900 but only sell 3 ZEC", 10, [["fall", 900, 30]]],
    ["10ZEC@900", 10, [["fall", 900, 100]]],
    ["sell 2.5 zec if zec > 1300", 2.5, [["rise", 1300, 100]]],
    ["2.5 ZEC, sell when price<=$900", 2.5, [["fall", 900, 100]]],
    ["2.5 ZEC, sell if it drops >10%", 2.5, [["fall", 10, 100]]],
    ["2.5 ZEC, sell if ZEC >10% down", 2.5, [["fall", 10, 100]]],
    ["2.5 ZEC -> 900", 2.5, [["fall", 900, 100]]],
    ["10 ZEC, 900 stop", 10, [["fall", 900, 100]]],
    [
      "10 ZEC, giá 900 thì bán một nửa, 800 bán nốt",
      10,
      [
        ["fall", 900, 50],
        ["fall", 800, 50],
      ],
    ],
    // Ten percent less, and not ninety.
    ["10 ZEC, stop at 90% of the current price", 10, [["fall", 10, 100]]],
    ["10 ZEC, sell $5000 worth at 900", null, [["fall", 900, 100]]],
    [
      "10 ZEC, floor 900, ceiling 1300",
      10,
      [
        ["fall", 900, 100],
        ["rise", 1300, 100],
      ],
    ],
    ["10 ZEC, sell if it drops 10% from 1100", 10, [["fall", 990, 100]]],
    ["10 ZEC, giá tăng 10% từ 1200 thì bán", 10, [["rise", 1320, 100]]],
    // What was paid once is no level, and a gain on it is not a gain on today's price.
    ["I bought 10 ZEC at $800, stop at $750", 10, [["fall", 750, 100]]],
    ["10 ZEC bought at 800, sell 50% at 900", 10, [["fall", 900, 50]]],
    ["10 ZEC bought at 800, sell if it drops 10%", 10, [["fall", 10, 100]]],
    ["10 ZEC bought at 800, sell at 20% profit", 10, []],
    ["10 ZEC mua giá 800, lời 20% thì bán", 10, []],
    ["10 ZEC, sell at 900 and buy again at 700", 10, [["fall", 900, 100]]],
    ["10 ZEC, stop 900 with 2% slippage, max fee 1%", 10, [["fall", 900, 100]]],
    ["10 ZEC, if it drops 10% sell half and keep the rest", 10, [["fall", 10, 50]]],
    ["10 ZEC, stop 900, sell only 5", 10, [["fall", 900, 50]]],
    ["10 ZEC, sell at least 5 if it drops 10%", 10, [["fall", 10, 50]]],
    [
      "10 ZEC, nếu xuống 900 bán 3, xuống 800 bán 7",
      10,
      [
        ["fall", 900, 30],
        ["fall", 800, 70],
      ],
    ],
    // Another coin, or a rule that repeats, is not something this page can watch.
    ["10 ZEC, sell if BTC drops 10%", 10, []],
    ["10 ZEC, sell 10% every 5% down", 10, []],
    ["10 ZEC into USDT on BNB at 900", 10, [["fall", 900, 100]]],
    ["sell 5 ZEC at 10% profit", 5, [["rise", 10, 100]]],
    ["sell 5 ZEC at a 10% loss", 5, [["fall", 10, 100]]],
    [
      "5 ZEC, stop 10% profit 20%",
      5,
      [
        ["fall", 10, 100],
        ["rise", 20, 100],
      ],
    ],
    ["5 ZEC, 10% lời thì bán", 5, [["rise", 10, 100]]],
    // A hundred less than now, and not a price of a hundred.
    ["10 ZEC, sell if it drops $100", 10, [["fall", 960, 100]]],
    ["10 ZEC, sell if it drops by 100 dollars", 10, [["fall", 960, 100]]],
    ["10 ZEC bán khi giảm 100 đô", 10, [["fall", 960, 100]]],
    ["10 ZEC, sell if it rises $150", 10, [["rise", 1210, 100]]],
    ["10 ZEC, sell if it drops to 900", 10, [["fall", 900, 100]]],
    ["10 ZEC, sell if it drops 900", 10, [["fall", 900, 100]]],
    ["10 ZEC bán khi giảm còn 900", 10, [["fall", 900, 100]]],
    ["10 ZEC, stop 5% below 1000", 10, [["fall", 950, 100]]],
    [
      "10 ZEC: SL 900, TP1 1200, TP2 1400",
      10,
      [
        ["fall", 900, 100],
        ["rise", 1200, 50],
        ["rise", 1400, 50],
      ],
    ],
  ])("reads how much and where: %s", (text, amount, exits) => {
    const { plan } = readSentence(text, 1060);
    expect(plan.amount).toBe(amount);
    expect(plan.exits.map((x) => [x.side, x.level.value, x.share])).toEqual(exits);
  });
  it.each([
    "10 ZEC, sell if it drops by $100",
    "10 ZEC bán khi giảm 100 đô",
    "10 ZEC, stop 5% below 1000",
  ])("can be dragged to any price: %s", (text) => {
    const span = readSentence(text, 1060).spans.find((x) => x.kind === "level")!;
    for (const value of [1000, 905, 400, 95.5]) {
      const next = readSentence(rewrite(text, span, value), 1060).plan;
      expect(next.exits).toMatchObject([{ side: "fall", level: { unit: "price", value } }]);
      expect(next.amount).toBe(10);
    }
  });
  it.each<[string, number, number, number]>([
    // The amount as a wallet shows it, and thousands as people write them.
    ["4.312 ZEC, stop 900", 1000, 4.312, 900],
    ["4,312 ZEC, stop 900", 1000, 4312, 900],
    ["4,312 ZEC, giảm còn 900 thì bán", 1000, 4.312, 900],
    // Which one a price is, today's price tells.
    ["4 ZEC, stop 1.050", 1100, 4, 1050],
    ["4 ZEC, stop 1,050", 1100, 4, 1050],
    ["4 ZEC, stop 52.125", 60, 4, 52.125],
    ["4 ZEC, sell if it drops 12.125%", 1100, 4, 12.125],
    ["4 ZEC, stop $1.125k", 1200, 4, 1125],
  ])("settles %s at %d", (text, price, amount, level) => {
    const { plan } = readSentence(text, price);
    expect([plan.amount, plan.exits[0]?.level.value]).toEqual([amount, level]);
  });
  it("trails by dollars as a part of today's price", () => {
    const text = "10 ZEC trail by $53";
    const { plan, spans } = readSentence(text, 1060);
    const level = { unit: "percent", value: 5 };
    expect(plan.exits).toEqual([{ side: "fall", level, share: 100, trailing: true }]);
    const span = spans.find((x) => x.kind === "level")!;
    expect(rewrite(text, span, 7.5)).toBe("10 ZEC trail by 7.5%");
    const part = "10 ZEC, stop at 90% of the price";
    const [now] = readSentence(part, 1060).spans.filter((x) => x.kind === "level");
    expect(rewrite(part, now, 12)).toBe("10 ZEC, stop at -12%");
  });
  it.each(["cắt lỗ động 8%", "bám giá 8%", "tụt 8% từ đỉnh thì bán", "8% trailing stop"])(
    "follows the price: %s",
    (words) => {
      expect(readSentence(`10 ZEC, ${words}`, 1060).plan.exits).toEqual([
        { side: "fall", level: { unit: "percent", value: 8 }, share: 100, trailing: true },
      ]);
    },
  );
  it("watches for as long as it is told", () => {
    const days = (text: string) => readSentence(`2 ZEC, stop 900 ${text}`, 1000).plan.days;
    expect(["14d", "for 48 hours", "36h", "trong 12 giờ", "for 2 weeks"].map(days)).toEqual([
      14, 2, 2, 1, 14,
    ]);
    expect(readSentence("2 ZEC, stop 900đ", 1000).plan.days).toBe(30);
  });
  it("does not take an amount in dollars for a price", () => {
    for (const text of ["Sell 100 USD of ZEC if it drops 10%", "bán 100 đô ZEC khi giảm 10%"]) {
      const { plan } = readSentence(text, 1000);
      expect(plan.amount).toBeNull();
      expect(plan.exits.map((exit) => exit.level)).toEqual([{ unit: "percent", value: 10 }]);
    }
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
  it("reads 6,000 made-up plans back as they were meant", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const between = (low: number, high: number, digits = 0) =>
      Number((low + random() * (high - low)).toFixed(digits));
    for (let round = 0; round < 6_000; round += 1) {
      const price = between(20, 3_000, 2);
      const amount = between(0.01, random() < 0.5 ? 30 : 900, random() < 0.5 ? 0 : 3) || 1;
      const piece = Number((amount * between(0.1, 0.9, 1)).toFixed(4));
      const share = Math.round((piece / amount) * 10_000) / 100;
      const [low, lower] = [
        between(price * 0.55, price * 0.95, 1),
        between(price * 0.52, price * 0.54, 1),
      ];
      const high = between(price * 1.05, price * 1.8, 1);
      const [part, more] = [between(1, 40, 1), between(41, 80, 1)];
      const off = between(price * 0.06, price * 0.45, 1);
      const under = Number((price - off).toFixed(2));
      type Said = [string, ...[string, number, number][]];
      const cases: Said[] = [
        [`Keep ${amount} ZEC, sell if it drops ${part}%`, ["fall", part, 100]],
        [
          `${amount} ZEC, sell half at -${part}%, the rest at -${more}%`,
          ["fall", part, 50],
          ["fall", more, 50],
        ],
        [
          `${amount} ZEC, stop ${low}, take profit ${high}`,
          ["fall", low, 100],
          ["rise", high, 100],
        ],
        [`${amount}ZEC@${low}`, ["fall", low, 100]],
        [`sell ${piece} of my ${amount} ZEC at $${low}`, ["fall", low, share]],
        [`${amount} ZEC, sell ${piece} ZEC if it falls to ${low}`, ["fall", low, share]],
        [`${amount} ZEC, sell if it drops by $${off}`, ["fall", under, 100]],
        [`${amount} ZEC, never sell under ${low}, take profit ${high}`, ["rise", high, 100]],
        [`${amount} ZEC when price goes from ${price} to ${low}`, ["fall", low, 100]],
        [`${amount} ZEC, SL ${low}, TP1 ${high}`, ["fall", low, 100], ["rise", high, 100]],
        [`Giữ ${amount} ZEC, giảm ${part}% thì bán, sang USDT`, ["fall", part, 100]],
        [
          `${amount} ZEC, giá ${low} thì bán một nửa, ${lower} bán nốt`,
          ["fall", low, 50],
          ["fall", lower, 50],
        ],
        [`${amount} ZEC bought at ${lower}, stop ${low}, max fee 1%`, ["fall", low, 100]],
        [`${amount} ZEC, if it drops ${part}% sell half and keep the rest`, ["fall", part, 50]],
        [`${amount} ZEC cắt lỗ ${low} chốt lời ${high}`, ["fall", low, 100], ["rise", high, 100]],
        [`bán ${piece} trong ${amount} ZEC khi giảm còn ${low}`, ["fall", low, share]],
        [`${amount} ZEC, đừng bán dưới ${low}, tăng ${part}% thì bán`, ["rise", part, 100]],
      ];
      const [text, ...exits] = cases[round % cases.length];
      const { plan } = readSentence(text, price);
      const got = plan.exits.map((x) => [x.side, x.level.value, x.share]);
      expect([plan.amount, ...got], `${text} at ${price}`).toEqual([amount, ...exits]);
    }
  });
  it("survives 5,000 jumbled sentences", () => {
    const words =
      "12 1,250.5 0.5 1/2 ZEC stop at -10% 25% $880 880 half the rest trail take profit into USDC USDT sell if drops rises for 30 days giữ giảm tăng bán một nửa phần còn lại đổi sang trong 7 ngày chạm cắt lỗ chốt lời , . and % 1k 2k 0 -5 🙂 1e9 of my keep profit by from to below not sell until 5 100".split(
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

describe("the same words in another shape", () => {
  const SAID = [
    "Giữ 12 ZEC, tăng gấp đôi thì bán một nửa, phần còn lại bám đỉnh 15%",
    "12 ZEC, giữ lại 2 ZEC, bán phần còn lại nếu giảm 10%",
    "12 ZEC, sell half if it falls 10% from its high, into USDC, for 2 weeks",
    "Canh 12 ZEC đến hết tháng 1, giảm 12% thì bán",
    "12 ZEC, take profit 1/3 at 1200, the rest if price is less than 900",
    "12 ZEC, chốt lời 20%/30%/40%",
    "1 250 ZEC, stop 1 000, target 1 300",
    "I hold 12 ZEC bought at 700, don't sell below 800, stop at 900, limit 890",
  ];
  const now = new Date(2027, 0, 1, 12).getTime();
  it.each(SAID)("means the same: %s", (said) => {
    const { plan, spans } = readSentence(said, PRICE, now);
    expect(plan.exits.length).toBeGreaterThan(0);
    for (const other of [
      said.replaceAll(" ", "  "),
      said.replaceAll(" ", "\u00a0"),
      `  ${said} `,
      said.toUpperCase(),
      said.normalize("NFD"),
      `${said}.`,
    ])
      expect(readSentence(other, PRICE, now).plan, other).toEqual(plan);
    // The colours still sit on the same words.
    const wide = said.replaceAll(" ", "  ");
    const cut = (text: string, { start, end }: { start: number; end: number }) =>
      text.slice(start, end).replaceAll("  ", " ");
    expect(readSentence(wide, PRICE, now).spans.map((span) => cut(wide, span))).toEqual(
      spans.map((span) => cut(said, span)),
    );
  });
  it("changes one level and nothing else when the line is dragged", () => {
    for (const said of SAID) {
      const { plan, spans } = readSentence(said, PRICE, now);
      for (const span of spans.filter(({ kind }) => kind === "level")) {
        const { side, level } = plan.exits[span.exit!];
        const value = level.unit === "percent" ? 37 : side === "fall" ? 777 : 1555;
        const exits = structuredClone(plan.exits);
        exits[span.exit!].level.value = value;
        const next = rewrite(said, span, value);
        expect(readSentence(next, PRICE, now).plan, next).toEqual({ ...plan, exits });
      }
    }
  });
});

describe("putting the wallet's amount into a sentence", () => {
  it("replaces the words that stand for it and keeps the rest", () => {
    for (const [typed, wanted] of [
      ["Keep all my ZEC, sell if it drops 15%", "Keep 7.5 ZEC, sell if it drops 15%"],
      ["my zec, trail 12%, into USDC", "7.5 ZEC, trail 12%, into USDC"],
      ["sell all of my ZEC at 900", "sell 7.5 ZEC at 900"],
      ["Giữ hết ZEC, giảm 15% thì bán", "Giữ 7.5 ZEC, giảm 15% thì bán"],
      ["toàn bộ ZEC của tôi, giảm 10% thì bán", "7.5 ZEC, giảm 10% thì bán"],
      ["sell if it drops 15%", "7.5 ZEC, sell if it drops 15%"],
      ["Keep 12 ZEC, sell if it drops 15%", "Keep 7.5 ZEC, sell if it drops 15%"],
      ["", "7.5 ZEC"],
    ]) {
      expect(withAmount(typed, 7.5, 1000), typed).toBe(wanted);
      expect(readSentence(wanted, 1000).plan.amount, typed).toBe(7.5);
    }
  });
});
