import { describe, expect, it } from "vitest";
import { means, readSentence } from "@/lib/sentence";

/** A Thursday. */
const now = new Date(2026, 11, 31, 15, 0).getTime();
const read = (end: string, at = now) => readSentence(`2 ZEC, stop 900 ${end}`, 1000, at).plan;

describe("the day a plan ends", () => {
  it.each<[string, number]>([
    ["until tomorrow", 1],
    ["until Friday", 1],
    ["till next Thursday", 7],
    ["until Sunday", 3],
    ["until January 15", 15],
    ["until Jan 15th", 15],
    ["until the 15th of January", 15],
    ["until March", 60],
    ["through January", 31],
    ["by Friday", 1],
    ["till the end of January", 31],
    ["until the end of the month", 1],
    ["until end of week", 3],
    ["until 1/15", 15],
    ["đến thứ hai", 4],
    ["đến thứ 2", 4],
    ["tới chủ nhật", 3],
    ["đến ngày 15/1", 15],
    ["đến 5/2", 36],
    ["đến 15 tháng 1", 15],
    ["đến hết tháng 1", 31],
    ["đến cuối tuần", 3],
    ["until 2027-01-15", 15],
    ["until 1/15/2027", 15],
    ["đến 15/1/2027", 15],
    ["until the 15th", 15],
    ["until the 31st", 1],
    ["đến ngày 15", 15],
    ["this week", 3],
    ["tuần này", 3],
    ["for the weekend", 3],
    ["for a week", 7],
    ["for two weeks", 14],
    ["within three days", 3],
    ["trong một tuần", 7],
    ["trong vòng hai tuần", 14],
    ["trong ba tháng", 90],
  ])("2 ZEC, stop 900 %s", (end, days) => {
    const plan = read(end);
    expect(plan.days).toBe(days);
    expect(plan.exits.map((exit) => exit.level.value)).toEqual([900]);
  });
  it("leaves alone what is no date, or could be two", () => {
    for (const end of [
      "",
      "until 1/5",
      "until 31/31",
      "until 1/5/2027",
      "until 2027-15-40",
      "until February 30",
      "until it rains",
    ])
      expect(read(end).days, end).toBe(30);
    const later = readSentence("2 ZEC, don't sell until Friday, stop 900", 1000, now);
    expect(later.plan.days).toBe(30);
    expect(readSentence("2 ZEC, don't sell until it hits 900", 1000, now).plan.exits).toHaveLength(
      1,
    );
  });
  it("does not end a plan after an hour that was about the price", () => {
    expect(read("if it stays there for 1 hour").days).toBe(30);
    expect(read("for 12 hours").days).toBe(1);
  });
  it("still means the same plan on a later day", () => {
    const text = "2 ZEC, stop 900 until January 15";
    const { plan } = readSentence(text, 1000, now);
    expect(means(text, plan, 1000, now)).toBe(true);
    expect(means(text, plan, 1000, now + 3 * 86_400_000)).toBe(false);
  });
});
