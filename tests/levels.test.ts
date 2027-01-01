import { describe, expect, it } from "vitest";
import { chartLevels } from "@/lib/levels";
import { readSentence } from "@/lib/sentence";
import type { PlanView, SaleView } from "@/lib/view";
import { WORDS } from "@/lib/words";

const words = WORDS.en;
const { plan } = readSentence("12 ZEC, sell half at -10%, the rest at -20%", 1000);
const sale = (change: Partial<SaleView>): SaleView => ({
  exit: 0,
  firedAt: 5,
  price: 890,
  level: 900,
  zec: "6",
  manual: false,
  stage: "ask",
  dollars: null,
  expected: null,
  tx: null,
  block: null,
  landedAt: null,
  code: null,
  way: null,
  unseen: null,
  walletOpen: false,
  walletAsked: false,
  returned: 0,
  proof: null,
  offer: null,
  ...change,
});
const view = (sales: SaleView[]) =>
  ({ plan, zec: "12", reference: 1000, peak: 1000, levels: [900, 800], sales }) as PlanView;

describe("what the chart shows of a plan", () => {
  it("places a plan that is not armed by the price now, less what the route keeps", () => {
    const levels = chartLevels(plan, null, 1000, 1, words);
    expect(levels.map((level) => level.price)).toEqual([900, 800]);
    expect(levels.map((level) => Math.round(level.distance))).toEqual([-10, -20]);
    expect(levels.map((level) => level.dollars)).toEqual([6 * 900 * 0.99, 6 * 800 * 0.99]);
    expect(levels.every((level) => level.fired === undefined)).toBe(true);
  });

  it("keeps an armed plan where it was armed, whatever the price does", () => {
    const levels = chartLevels(plan, view([]), 700, 0, words);
    expect(levels.map((level) => level.price)).toEqual([900, 800]);
    expect(levels.map((level) => Math.round(level.distance))).toEqual([-10, -20]);
  });

  it("writes the real dollars once a level has sold, and leaves the other one waiting", () => {
    const [first, second] = chartLevels(plan, view([sale({ dollars: "5301.5" })]), 890, 1, words);
    expect(first).toMatchObject({ dollars: 5301.5, fired: { name: words.steps.sold } });
    expect(second.fired).toBeUndefined();
  });

  it("shows no money where the ZEC came back", () => {
    const [first] = chartLevels(plan, view([sale({ code: "refunded" })]), 890, 1, words);
    expect(first).toMatchObject({ dollars: null, fired: { back: true } });
  });

  it("drops the levels that a sale by hand leaves behind", () => {
    const sold = sale({ manual: true, price: 950, zec: "12" });
    const levels = chartLevels(plan, view([sold]), 950, 0, words);
    expect(levels).toHaveLength(1);
    expect(levels[0]).toMatchObject({ price: 950, fired: { manual: true, name: words.byHand } });
  });
});
