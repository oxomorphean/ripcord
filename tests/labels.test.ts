import { describe, expect, it } from "vitest";
import { placeBeside, placeLabels } from "@/lib/labels";

const struck = (lines: number[], at: number[], size: number) =>
  at.some((top) => lines.some((y) => y > top + 1 && y < top + size - 1));

describe("chart labels", () => {
  it("hang under their line when there is room", () => {
    expect(placeLabels([100, 300], 60, 0, 400)).toEqual([100, 300]);
  });
  it("move above the line instead of being struck through by the next one", () => {
    expect(placeLabels([200, 240], 60, 0, 400)).toEqual([140, 240]);
    expect(placeLabels([240, 200], 60, 0, 400)).toEqual([240, 140]);
  });
  it("stand on the line of a target, and hang under a stop", () => {
    expect(placeLabels([100, 300], 60, 0, 400, [true, false])).toEqual([40, 300]);
    expect(placeLabels([100, 150], 60, 0, 400, [true, false])).toEqual([40, 150]);
  });
  it("stay on the chart at its lower edge", () => {
    expect(placeLabels([395], 60, 0, 400)).toEqual([335]);
  });
  it("never cover each other, and two levels never strike a label", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 400; round += 1) {
      const lines = Array.from({ length: 1 + (round % 4) }, () => 34 + random() * 366);
      const at = placeLabels(lines, 60, 0, 430);
      const sorted = [...at].sort((a, b) => a - b);
      sorted.slice(1).forEach((y, i) => expect(y - sorted[i]).toBeGreaterThanOrEqual(59.9));
      for (const y of at) expect(y >= 0 && y + 60 <= 430).toBe(true);
      if (lines.length <= 2) expect(struck(lines, at, 60), lines.join()).toBe(false);
    }
  });
});

describe("the price beside its line", () => {
  it("stays where it is when nothing is in the way", () => {
    expect(placeBeside(100, 40, 0, 400, [[200, 260]])).toBe(100);
  });
  it("moves to the nearest free place", () => {
    expect(placeBeside(100, 40, 0, 400, [[120, 180]])).toBe(80);
    expect(placeBeside(100, 40, 0, 400, [[90, 150]])).toBe(50);
    expect(placeBeside(10, 40, 0, 400, [[30, 90]])).toBe(90);
  });
  it("gives up when there is no room", () => {
    expect(placeBeside(10, 40, 0, 100, [[30, 90]])).toBeNull();
  });
  it("never touches a label, wherever the levels are", () => {
    for (let a = 0; a < 400; a += 13)
      for (let b = a; b < 400; b += 17) {
        const at = placeBeside(150, 46, 0, 406, [
          [a, a + 66],
          [b, b + 66],
        ]);
        expect(at).not.toBeNull();
        for (const from of [a, b])
          expect(at! + 46 <= from + 0.01 || at! >= from + 65.99).toBe(true);
      }
  });
});
