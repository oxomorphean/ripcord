import { describe, expect, it } from "vitest";
import { roundSize } from "@/lib/client";
import {
  arm,
  combine,
  finished,
  hardestSale,
  sellAmount,
  step,
  type WatchState,
} from "@/lib/engine";
import {
  fromAtomic,
  planSchema,
  problems,
  toAtomic,
  triggerPrice,
  zecToAtomic,
  type Plan,
} from "@/lib/plan";
import { replayYear, type Candle } from "@/lib/backtest";
import { readSentence } from "@/lib/sentence";

const plan = (text: string): Plan => readSentence(text, 1000).plan;
const now = 1_800_000_000_000;
const q = (source: string, price: number, age = 0) => ({ source, price, at: now - age });

describe("a trusted price", () => {
  it("is the median of sources that agree", () => {
    const r = combine([q("a", 1000), q("b", 1002), q("c", 1001)], now);
    expect(r.price).toBe(1001);
    expect(r.used).toEqual(["a", "b", "c"]);
  });
  it("leaves out one exchange printing a wrong price", () => {
    const r = combine([q("a", 1000), q("b", 1002), q("c", 610)], now);
    expect(r.price).toBe(1001);
    expect(r.dropped).toEqual([{ source: "c", why: "outlier" }]);
  });
  it("is there with the two slowest sources, but not once both stand still", () => {
    expect(combine([q("Coinbase", 1000, 17_000), q("NEAR", 1001, 20_000)], now).price).toBe(1000.5);
    expect(combine([q("Coinbase", 1000, 20_000), q("NEAR", 1001, 20_000)], now).price).toBeNull();
  });
  it("is missing when one source is alone, stale, or two pairs disagree", () => {
    expect(combine([q("a", 1000)], now).price).toBeNull();
    expect(combine([q("a", 1000), q("b", 1000, 200_000)], now).price).toBeNull();
    expect(combine([q("a", 1000), q("b", 1001), q("c", 800), q("d", 801)], now).price).toBeNull();
    expect(combine([], now).price).toBeNull();
    expect(combine([q("a", NaN), q("b", 0), q("c", -4)], now).price).toBeNull();
  });
  it("follows a real fall that every source shows", () => {
    expect(combine([q("a", 700), q("b", 702), q("c", 699)], now).price).toBe(700);
  });
});

function run(p: Plan, prices: [seconds: number, price: number][], start = 1000) {
  let state: WatchState = arm(p, start, now);
  const fired: string[] = [];
  for (const [seconds, price] of prices) {
    const out = step(p, state, price, now + seconds * 1000);
    state = out.state;
    for (const f of out.fired) fired.push(`${f.exit}@${seconds}s:${Math.round(f.level)}`);
  }
  return { state, fired };
}

describe("firing", () => {
  const stop = plan("10 ZEC, stop at 850");
  it("waits until the price has stayed past the level", () => {
    expect(
      run(stop, [
        [10, 849],
        [20, 848],
        [29, 847],
      ]).fired,
    ).toEqual([]);
    expect(
      run(stop, [
        [10, 849],
        [20, 848],
        [30, 847],
      ]).fired,
    ).toEqual(["0@30s:850"]);
  });
  it("ignores a wick that comes straight back", () => {
    expect(
      run(stop, [
        [10, 840],
        [20, 900],
        [30, 840],
        [40, 845],
      ]).fired,
    ).toEqual([]);
  });
  it("counts from zero after a gap without prices", () => {
    expect(
      run(stop, [
        [10, 840],
        [400, 840],
      ]).fired,
    ).toEqual([]);
    expect(
      run(stop, [
        [10, 840],
        [400, 840],
        [420, 838],
      ]).fired,
    ).toEqual(["0@420s:850"]);
  });
  it("remembers when nobody watched", () => {
    const armed = arm(stop, 1000, 0);
    const near = step(stop, armed, 990, 119_000).state;
    expect(near.unwatched).toBeUndefined();
    const { state } = step(stop, near, 980, 7_319_000);
    expect(state.unwatched).toEqual({ from: 119_000, to: 7_319_000 });
    // It stays for the owner to read, and is not about the time after everything was sold.
    const low = step(stop, state, 840, 7_324_000).state;
    const sold = step(stop, low, 840, 7_345_000).state;
    expect(sold.fired[0]).not.toBeNull();
    expect(step(stop, sold, 700, 9_999_000).state.unwatched).toEqual(state.unwatched);
  });
  it("watches on after the device's clock is put right", () => {
    const hour = 3_600_000;
    // Armed with a clock that was two hours ahead.
    const armed = arm(stop, 1000, now + 2 * hour);
    const first = step(stop, armed, 840, now);
    expect(first.fired).toEqual([]);
    expect(first.state).toMatchObject({ lastAt: now, lastPrice: 840, crossedSince: [now] });
    expect(first.state.unwatched).toBeUndefined();
    expect(step(stop, first.state, 840, now + 20_000).fired).toHaveLength(1);
  });
  it("fires once only", () => {
    const { fired } = run(stop, [
      [10, 800],
      [30, 800],
      [60, 800],
      [90, 700],
    ]);
    expect(fired).toEqual(["0@30s:850"]);
  });
  it("ignores a price that arrives out of order", () => {
    const state = step(stop, arm(stop, 1000, now), 990, now + 50_000).state;
    expect(step(stop, state, 100, now + 40_000).state).toBe(state);
  });
  it("raises a trailing stop with the price and never lowers it", () => {
    const p = plan("10 ZEC, trail 10%");
    const { fired, state } = run(p, [
      [10, 1200],
      [20, 1150],
      [30, 1081],
      [40, 1079],
      [60, 1078],
    ]);
    expect(state.peak).toBe(1200);
    expect(fired).toEqual(["0@60s:1080"]);
  });
  it("sells in steps and at a target", () => {
    const p = plan("10 ZEC, sell half if it falls 10%, the rest at 20%");
    const { fired, state } = run(p, [
      [10, 890],
      [30, 890],
      [40, 790],
      [60, 790],
    ]);
    expect(fired).toEqual(["0@30s:900", "1@60s:800"]);
    expect(finished(p, state)).toBe(true);
    const up = plan("10 ZEC, stop at 900, take profit at 1300");
    const hit = run(up, [
      [10, 1310],
      [30, 1311],
    ]);
    expect(hit.fired).toEqual(["1@30s:1300"]);
    expect(finished(up, hit.state)).toBe(true);
  });
});

describe("amounts", () => {
  it("are exact", () => {
    expect(zecToAtomic(12)).toBe(1_200_000_000n);
    expect(zecToAtomic(0.1)).toBe(10_000_000n);
    expect(fromAtomic(1_250_000_00n, 8)).toBe("1.25");
    expect(fromAtomic("9823123456789012345678", 18)).toBe("9823.123456789012345678");
    expect(toAtomic("0.00000001", 8)).toBe(1n);
    expect(() => toAtomic("0.000000001", 8)).toThrow();
    expect(() => toAtomic("-1", 8)).toThrow();
  });
  it("leave no dust when every part has been sold", () => {
    const p = plan("10 ZEC, giảm 5%, 10%, 15%");
    const held = 1_000_000_001n;
    let left = held;
    for (let i = 0; i < 3; i += 1) left -= sellAmount(p, i, held, left);
    expect(left).toBe(0n);
    // Also when the furthest level was written first, so the last one written breaks first.
    left = held;
    for (const i of [2, 1, 0]) left -= sellAmount(p, i, held, left);
    expect(left).toBe(0n);
  });
  it("never sell more than is left", () => {
    const p = plan("10 ZEC, sell half if it falls 10%, take profit at 1300");
    expect(sellAmount(p, 1, 100n, 50n)).toBe(50n);
    expect(sellAmount(p, 0, 100n, 20n)).toBe(20n);
  });
});

describe("what cannot be armed", () => {
  it("says why", () => {
    expect(problems(plan("drops 15%"), 1000)).toEqual(["no_amount"]);
    expect(problems(plan("12 ZEC"), 1000)).toEqual(["no_exit"]);
    expect(problems(plan("12 ZEC, stop at 1100"), 1000)).toEqual(["already_crossed"]);
    expect(problems(plan("12 ZEC, take profit at 900"), 1000)).toEqual(["already_crossed"]);
    expect(problems(plan("12 ZEC, stop at 998"), 1000)).toEqual(["too_close"]);
    expect(problems(plan("12 ZEC, stop at 850"), 1000)).toEqual([]);
    // Four at most, and none is left out in silence.
    expect(problems(plan("12 ZEC, -10%, -20%, -30%, -40%"), 1000)).toEqual([]);
    expect(problems(plan("12 ZEC, -10%, -20%, -30%, -40%, -50%"), 1000)).toEqual(["too_many"]);
  });
  it("rejects shares over 100 and a trailing price", () => {
    const base = plan("12 ZEC, drops 10%");
    expect(planSchema.safeParse(base).success).toBe(true);
    const over = { ...base, exits: [base.exits[0], { ...base.exits[0], share: 10 }] };
    expect(planSchema.safeParse(over).success).toBe(false);
    const trailing = {
      ...base,
      exits: [{ ...base.exits[0], trailing: true, level: { unit: "price", value: 9 } }],
    };
    expect(planSchema.safeParse(trailing).success).toBe(false);
  });
  it("puts levels where the words say", () => {
    const [exit] = plan("12 ZEC, trail 10%").exits;
    expect(triggerPrice(exit, 1000, 1500)).toBeCloseTo(1350);
    expect(triggerPrice(exit, 1000, 900)).toBeCloseTo(900);
  });
});

describe("the past year", () => {
  const hour = 3_600_000;
  const candles = (closes: number[]): Candle[] =>
    closes.map((c, i) => [i * hour, c * 1.001, c * 0.999, c]);
  it("counts exits and the times the price came back", () => {
    const flat = Array.from({ length: 60 }, () => 100);
    const dip = [...flat, 84, 90, 110, ...flat, ...flat];
    const past = replayYear(plan("1 ZEC, drops 15%"), candles(dip))!;
    expect(past.exits).toHaveLength(1);
    expect(past.exits[0].level).toBeCloseTo(85);
    expect(past.returned).toBe(1);
    expect(past.exits[0].backAfterHours).toBe(1);
  });
  it("says nothing for a plan it cannot replay", () => {
    expect(replayYear(plan("1 ZEC, stop at 800"), candles([1, 2, 3]))).toBeNull();
    expect(
      replayYear(plan("1 ZEC, take profit at 1800"), candles(Array(100).fill(1000))),
    ).toBeNull();
  });
});

describe("what the route is asked", () => {
  it("is about one sale, not the whole plan", () => {
    expect(hardestSale(plan("1000 ZEC, stop 900"))).toBe(1000);
    expect(hardestSale(plan("1000 ZEC, sell half at -10%, the rest at -20%"))).toBe(500);
    expect(hardestSale(plan("1000 ZEC, sell 30% at -10%, the rest at -20%"))).toBe(700);
    expect(hardestSale(plan("12 ZEC"))).toBe(12);
    // The route has a least amount too, and there the smallest step is the first to fail.
    expect(hardestSale(plan("0.01 ZEC, sell 10% at -10%, the rest at -20%"))).toBe(0.001);
  });
  it("never gives the exact size away", () => {
    expect([0.0123, 1.4, 12, 34, 88, 199].map(roundSize)).toEqual([0.01, 1, 10, 50, 100, 200]);
    expect([240, 700, 849, 960].map(roundSize)).toEqual([200, 700, 800, 1000]);
  });
});
