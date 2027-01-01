import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asDistances, rehearse } from "@/lib/rehearse";
import { readSentence } from "@/lib/sentence";
import { DAYS, merge, toCandles, type Series } from "@/lib/series";
import { replayYear } from "@/lib/backtest";

const day = (name: string) =>
  JSON.parse(readFileSync(`public/days/${name}.json`, "utf8")) as Series;
const plan = (text: string, price = 1000) => readSentence(text, price).plan;

describe("a real day", () => {
  it("leaves 5 June near the stop while the price goes on falling", () => {
    const run = rehearse(plan("10 ZEC, drops 15%"), day("2026-06-05"), 0.8);
    expect(run.exits).toHaveLength(1);
    const [exit] = run.exits;
    expect(exit.level).toBeCloseTo(run.closes[0] * 0.85, 5);
    expect(exit.price).toBeLessThanOrEqual(exit.level);
    expect(exit.price).toBeGreaterThan(exit.level * 0.97);
    expect(Math.min(...run.closes)).toBeLessThan(run.closes[0] * 0.6);
    // Once out, what is held no longer moves.
    expect(run.value.at(-1)).toBe(run.value[exit.bar]);
    expect(run.end.value).toBeGreaterThan(run.end.price);
  });
  it("shows the day a stop costs money: 5 February fell, then came all the way back", () => {
    const run = rehearse(plan("10 ZEC, drops 10%"), day("2026-02-05"), 0.8);
    expect(run.exits).toHaveLength(1);
    expect(run.end.value).toBeLessThan(run.end.price);
  });
  it("sits through the one-minute flash of 22 August", () => {
    const run = rehearse(plan("10 ZEC, trail 12%"), day("2026-08-22"), 0.8);
    const under = run.closes.filter((close, bar) => close < run.levels[bar][0]!);
    expect(under).toHaveLength(1);
    expect(run.exits).toEqual([]);
  });
  it("holds everything when nothing fires", () => {
    const run = rehearse(plan("10 ZEC, drops 90%"), day("2026-06-05"), 0.8);
    expect(run.exits).toEqual([]);
    expect(run.value).toEqual(run.closes);
  });
  it("sells in steps", () => {
    const run = rehearse(
      plan("10 ZEC, sell half if it falls 10%, the rest at 20%"),
      day("2026-06-05"),
      0,
    );
    expect(run.exits.map((x) => Math.round(x.share))).toEqual([50, 50]);
    expect(run.levels[0].every((x) => x !== null)).toBe(true);
    expect(run.levels.at(-1)!.every((x) => x === null)).toBe(true);
  });
  it("sells at the price of the minute the ZEC arrives, not of the one the level broke", () => {
    const at = (minutes: number) =>
      rehearse(plan("10 ZEC, drops 10%"), day("2026-06-05"), 0, minutes);
    const [now, later] = [at(0), at(8)];
    expect(later.exits[0].bar).toBe(now.exits[0].bar + 8);
    expect(later.exits[0].price).toBe(later.closes[later.exits[0].bar]);
    expect(later.exits[0].price).toBeLessThan(now.exits[0].price);
    expect(later.end.value).toBe(later.exits[0].price);
    // Until it lands the ZEC still moves with the market.
    expect(later.value[now.exits[0].bar + 4]).toBe(later.closes[now.exits[0].bar + 4]);
  });
  it("keeps the ZEC when the price runs away under a sale", () => {
    const closes = [...Array(30).fill(100), ...Array(5).fill(89), ...Array(30).fill(75)];
    const series = {
      source: "",
      at: 0,
      step: 60_000,
      bars: closes.map((c) => [c, c, c] as [number, number, number]),
    };
    const run = rehearse(plan("10 ZEC, drops 10%"), series, 0, 8);
    expect(run).toMatchObject({ undone: 1, exits: [], end: { price: 75, value: 75 } });
    const quick = rehearse(plan("10 ZEC, drops 10%"), series, 0, 1);
    expect(quick).toMatchObject({ undone: 0, end: { price: 75, value: 89 } });
  });
  it("settles a sale that is under way when the day ends", () => {
    const run = rehearse(plan("10 ZEC, drops 10%"), day("2026-06-05"), 0, 5_000);
    expect(run.exits.length + run.undone).toBe(1);
    expect(run.exits.every((exit) => exit.bar === run.closes.length - 1)).toBe(true);
  });
  it("carries a fixed price over as a distance", () => {
    const [exit] = asDistances(plan("10 ZEC, stop at 850"), 1000).exits;
    expect(exit.level).toEqual({ unit: "percent", value: expect.closeTo(15, 6) });
  });
});

describe("the files behind it", () => {
  it.each([...DAYS])("%s is whole", (name) => {
    const { bars, step } = day(name);
    expect(step).toBe(60_000);
    expect(bars).toHaveLength(960);
    for (const [high, low, close] of bars)
      expect(low <= close && close <= high && low > 0).toBe(true);
  });
  it("replays the year", () => {
    const year = toCandles(JSON.parse(readFileSync("public/year.json", "utf8")) as Series);
    expect(year).toHaveLength(8760);
    const past = replayYear(plan("10 ZEC, drops 15%"), year)!;
    expect(past.exits.length).toBeGreaterThan(1);
    expect(past.returned).toBeLessThanOrEqual(past.exits.length);
    const fresh = toCandles({ source: "", at: year[100][0], step: 3_600_000, bars: [[2, 1, 1.5]] });
    expect(merge(year, fresh)).toHaveLength(101);
    expect(merge(year, [])).toBe(year);
  });
});
