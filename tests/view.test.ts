import { describe, expect, it } from "vitest";
import { readSentence } from "@/lib/sentence";
import { newRecord, sellNow, viewOf, watch } from "@/lib/sale";
import { PRICE_MS, pace, traces } from "@/lib/view";

const armed = (text: string) =>
  newRecord("one", readSentence(text, 1000).plan, 1000, "wallet", 1_000_000);

describe("how often a page looks at the price", () => {
  it("does not give the level away: near, far and just past it are all the same", () => {
    const record = armed("10 ZEC, sell half at -10%, the rest at -20%");
    [1000, 921, 905, 899, 890, 910, 899].forEach((price, i) => {
      watch(record, price, 1_010_000 + i * 10_000);
      expect(record.sales).toHaveLength(0);
      expect(pace(viewOf(record))).toBe(PRICE_MS);
    });
  });
  it("is quicker only once the server was asked for an address, and knows anyway", () => {
    const record = armed("10 ZEC, sell half at -10%, the rest at -20%");
    watch(record, 860, 1_010_000);
    watch(record, 860, 1_031_000);
    expect(record.sales[0].stage).toBe("ask");
    expect(pace(viewOf(record))).toBe(PRICE_MS);
    const offer = { address: "t1", at: 1, out: "1", minOut: "1", deadline: 2, seconds: 460 };
    record.sales[0].offers.push(offer);
    expect(pace(viewOf(record))).toBe(2_500);
    record.sales[0].stage = "landed";
    expect(pace(viewOf(record))).toBe(PRICE_MS);
  });
});

describe("what the chains show", () => {
  const levels = [
    { index: 0, dollars: 5_400 },
    { index: 1, dollars: 4_800 },
  ];
  const steps = "12 ZEC, sell half at -10%, the rest at -20%";

  it("is one payment for every step, and nothing for a target on the other side", () => {
    const { plan } = readSentence(steps, 1000);
    expect(traces(plan, null, levels, 0.5, true)).toEqual({
      zec: 12,
      back: 0,
      dollars: 10_200,
      payments: 2,
      payouts: 2,
    });
    const both = readSentence("12 ZEC, stop 880, take profit 1300", 1000).plan;
    expect(traces(both, null, levels, 0.5, true)).toMatchObject({ zec: 12, payments: 1 });
  });
  it("counts only what was really paid", () => {
    const record = armed(steps);
    const seen = () => traces(record.plan, viewOf(record), levels, 0.5, true);
    watch(record, 860, 1_010_000);
    watch(record, 860, 1_031_000);
    // Asked, not paid: still only what it would show.
    expect(seen()).toMatchObject({ zec: 12, payments: 2 });
    const [sale] = record.sales;
    sale.stage = "landed";
    sale.received = "5123000000000000000000";
    expect(seen()).toEqual({ zec: 6, back: 0, dollars: 5_123, payments: 1, payouts: 1 });
  });
  it("is one payment when everything is sold by hand, whatever the plan said", () => {
    const record = armed(steps);
    sellNow(record, 1000, 1_010_000);
    const seen = traces(record.plan, viewOf(record), levels, 0.5, true);
    expect(seen).toMatchObject({ zec: 12, payments: 1, payouts: 1 });
    expect(seen.dollars).toBeCloseTo(11_940);
  });
  it("follows the side that broke", () => {
    const record = armed("12 ZEC, stop 880, take profit 1300");
    watch(record, 1310, 1_010_000);
    watch(record, 1310, 1_031_000);
    const seen = traces(record.plan, viewOf(record), levels, 0.5, true);
    expect(seen).toMatchObject({ zec: 12, payments: 1, payouts: 1 });
    expect(seen.dollars).toBeGreaterThan(15_000);
  });
  it("shows ZEC that came back, and no dollars for it", () => {
    const record = armed("12 ZEC, stop 900");
    const seen = () => traces(record.plan, viewOf(record), levels, 0.5, true);
    watch(record, 860, 1_010_000);
    watch(record, 860, 1_031_000);
    const [sale] = record.sales;
    Object.assign(sale, { stage: "review", code: "refunded", returned: 1 });
    expect(seen()).toEqual({ zec: 12, back: 12, dollars: null, payments: 1, payouts: 0 });
    // Selling it again does not take the first payment off the chain.
    Object.assign(sale, { stage: "ask", code: null });
    expect(seen()).toMatchObject({ zec: 12, back: 12, payments: 1, payouts: 0 });
    Object.assign(sale, { stage: "landed", received: "9000000000000000000000" });
    expect(seen()).toEqual({ zec: 24, back: 12, dollars: 9_000, payments: 2, payouts: 1 });
  });
  it("counts a failed swap as a payment that brought nothing", () => {
    const record = armed("12 ZEC, stop 900");
    watch(record, 860, 1_010_000);
    watch(record, 860, 1_031_000);
    Object.assign(record.sales[0], { stage: "paying", code: "swap_failed" });
    const paid = { address: "t1", at: 1, tx: null, seen: true };
    record.sales[0].paid = paid;
    expect(traces(record.plan, viewOf(record), levels, 0.5, true)).toEqual({
      zec: 12,
      back: 0,
      dollars: null,
      payments: 1,
      payouts: 0,
    });
  });
  it("shows one payment up front when the ZEC is handed over at the start", () => {
    const { plan } = readSentence(steps, 1000);
    expect(traces(plan, null, levels, 0.5, false)).toMatchObject({
      zec: 12,
      payments: 1,
      payouts: 2,
    });
  });
  it("says nothing it does not know", () => {
    const { plan } = readSentence("sell if it drops 10%", 1000);
    expect(traces(plan, null, [{ index: 0, dollars: null }], 0.5, true)).toMatchObject({
      zec: 0,
      dollars: null,
    });
  });
});
