import { describe, expect, it } from "vitest";
import { arm } from "@/lib/engine";
import { readSentence } from "@/lib/sentence";
import { newRecord, viewOf, watch } from "@/lib/sale";
import { pace } from "@/lib/view";

const armed = (text: string) =>
  newRecord("one", readSentence(text, 1000).plan, 1000, "wallet", 1_000_000);

describe("how often a page looks at the price", () => {
  it("is rare far from every level and often near one", () => {
    const record = armed("10 ZEC, sell half at -10%, the rest at -20%");
    expect(pace(viewOf(record))).toBe(8_000);
    watch(record, 921, 1_010_000);
    expect(pace(viewOf(record))).toBe(2_500);
    watch(record, 960, 1_020_000);
    expect(pace(viewOf(record))).toBe(8_000);
  });
  it("is often from the first crossing until the sale is over", () => {
    const record = armed("10 ZEC, sell half at -10%, the rest at -20%");
    watch(record, 860, 1_010_000);
    expect(viewOf(record).crossedAt).toBe(1_010_000);
    expect(pace(viewOf(record))).toBe(2_500);
    watch(record, 860, 1_031_000);
    expect(viewOf(record).sales).toHaveLength(1);
    expect(pace(viewOf(record))).toBe(2_500);
    record.sales[0].stage = "landed";
    expect(pace(viewOf(record))).toBe(8_000);
  });
  it("follows a trailing stop as it climbs", () => {
    const record = armed("10 ZEC, trailing stop 5%");
    record.watch = arm(record.plan, 1000, 1_000_000);
    watch(record, 1200, 1_010_000);
    expect(pace(viewOf(record))).toBe(8_000);
    watch(record, 1160, 1_020_000);
    expect(pace(viewOf(record))).toBe(2_500);
  });
});
