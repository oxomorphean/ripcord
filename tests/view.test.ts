import { describe, expect, it } from "vitest";
import { readSentence } from "@/lib/sentence";
import { newRecord, viewOf, watch } from "@/lib/sale";
import { PRICE_MS, pace } from "@/lib/view";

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
