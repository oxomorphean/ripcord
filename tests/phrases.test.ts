import { expect, it } from "vitest";
import { readSentence } from "@/lib/sentence";

/**
 * Every way to say how much with every way to say when, in both languages and both orders. Each has one
 * right answer, and a sentence that is read wrongly would sell at the wrong price.
 */

type Level = [words: string, side: "fall" | "rise", unit: "percent" | "price", value: number];
type Share = [words: string, percent: number];

const EN = {
  have: ["12 ZEC", "Keep 12 ZEC", "I hold 12 zec", "Protect my 12 ZEC"],
  fall: [
    ["it drops 15%", "fall", "percent", 15],
    ["it falls to 870", "fall", "price", 870],
    ["price goes below $870", "fall", "price", 870],
    ["ZEC loses 15%", "fall", "percent", 15],
    ["it dips under 870 dollars", "fall", "price", 870],
    ["it hits 870", "fall", "price", 870],
  ] as Level[],
  rise: [
    ["it rises 25%", "rise", "percent", 25],
    ["it climbs to 1250", "rise", "price", 1250],
    ["price goes above $1,250", "rise", "price", 1250],
    ["it hits 1250", "rise", "price", 1250],
    ["it jumps 25%", "rise", "percent", 25],
  ] as Level[],
  share: [
    ["", 100],
    ["half", 50],
    ["a third", 33.33],
    ["25%", 25],
    ["3 ZEC", 25],
    ["everything", 100],
  ] as Share[],
  sell: ["sell", "swap", "exit", "dump"],
  say: (have: string, sell: string, when: string) => [
    `${have}, ${sell} if ${when}`,
    `${have}, when ${when} ${sell}`,
    `${have}. Once ${when}, ${sell} into USDC`,
  ],
  steps: (have: string, first: string, share: string, second: string, rest: string) =>
    `${have}, sell ${share} if ${first}, and sell ${rest} if ${second}`,
  rest: "the rest",
};
const VI: typeof EN = {
  have: ["12 ZEC", "Giữ 12 ZEC", "Mình đang giữ 12 zec", "Bảo vệ 12 ZEC"],
  fall: [
    ["giảm 15%", "fall", "percent", 15],
    ["rớt xuống 870", "fall", "price", 870],
    ["giá xuống dưới 870 đô", "fall", "price", 870],
    ["mất 15%", "fall", "percent", 15],
    ["thủng 870", "fall", "price", 870],
    ["chạm 870", "fall", "price", 870],
  ],
  rise: [
    ["tăng 25%", "rise", "percent", 25],
    ["lên 1250", "rise", "price", 1250],
    ["giá vượt 1.250 đô", "rise", "price", 1250],
    ["chạm 1250", "rise", "price", 1250],
    ["lãi 25%", "rise", "percent", 25],
  ],
  share: [
    ["", 100],
    ["một nửa", 50],
    ["1/3", 33.33],
    ["25%", 25],
    ["3 ZEC", 25],
    ["hết", 100],
  ],
  sell: ["bán", "đổi", "xả", "chốt"],
  say: (have, sell, when) => [
    `${have}, ${sell} nếu ${when}`,
    `${have}, khi ${when} thì ${sell}`,
    `${have}, ${when} ${sell} sang USDC`,
  ],
  steps: (have, first, share, second, rest) =>
    `${have}, ${first} bán ${share}, ${second} bán ${rest}`,
  rest: "phần còn lại",
};

const read = (text: string) => {
  const { amount, exits } = readSentence(text, 1000).plan;
  return [amount, ...exits.map((x) => [x.side, x.level.unit, x.level.value, x.share])];
};
const exit = ([, side, unit, value]: Level, share: number) => [side, unit, value, share];

it.each([
  ["English", EN],
  ["Vietnamese", VI],
])("one level, %s", (_, { have, fall, rise, share, sell, say }) => {
  for (const owner of have)
    for (const verb of sell)
      for (const [much, percent] of share)
        for (const level of [...fall, ...rise])
          for (const text of say(owner, `${verb} ${much}`.trim(), level[0]))
            expect(read(text), text).toEqual([12, exit(level, percent)]);
});

it.each([
  ["English", EN],
  ["Vietnamese", VI],
])("two levels, %s", (_, { have, fall, rise, share, steps, rest }) => {
  const deep: Level =
    rest === "the rest"
      ? ["it drops 30%", "fall", "percent", 30]
      : ["giảm 30%", "fall", "percent", 30];
  const all = share.at(-1)![0];
  for (const owner of have)
    for (const [much, percent] of share.slice(1))
      for (const low of fall) {
        for (const high of rise) {
          const text = steps(owner, high[0], much, low[0], all);
          expect(read(text), text).toEqual([12, exit(high, percent), exit(low, 100)]);
        }
        if (percent === 100) continue;
        const text = steps(owner, low[0], much, deep[0], rest);
        const left = Math.round((100 - percent) * 100) / 100;
        expect(read(text), text).toEqual([12, exit(low, percent), exit(deep, left)]);
      }
});
