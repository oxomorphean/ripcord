import { describe, expect, it } from "vitest";
import { recentHours } from "@/lib/server/history";

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const bars = (from: number, count: number, unit: number, price: number) =>
  Array.from({ length: count }, (_, i) => [
    (from + i * HOUR) / unit,
    String(price),
    String(price + 2),
    String(price - 2),
    String(price + 1),
    "9",
  ]);
const kraken = {
  status: 200,
  body: { error: [], result: { XZECZUSD: bars(NOW - 720 * HOUR, 721, 1_000, 900), last: 1 } },
};

describe("recent hours", () => {
  it("joins two pages of Binance into one unbroken line", async () => {
    const series = await recentHours(async (url) => {
      const from = Number(new URL(url).searchParams.get("startTime"));
      return { status: 200, body: bars(from, 1_000, 1, 1000) };
    }, NOW);
    expect(series).toMatchObject({ source: "Binance ZECUSDT", step: HOUR, at: NOW - 1_999 * HOUR });
    expect(series.bars).toHaveLength(2_000);
    expect(series.bars[0]).toEqual([1002, 998, 1001]);
  });
  it("asks Kraken where Binance does not answer", async () => {
    const series = await recentHours(
      async (url) => (url.includes("binance") ? { status: 451, body: {} } : kraken),
      NOW,
    );
    expect(series).toMatchObject({ source: "Kraken ZECUSD", at: NOW - 720 * HOUR });
    expect(series.bars.at(-1)).toEqual([902, 898, 901]);
  });
  it("takes neither a line with a hole nor an empty one", async () => {
    const series = await recentHours(async (url) => {
      const from = Number(new URL(url).searchParams.get("startTime"));
      const body = bars(from, 1_000, 1, 1000).filter((_, i) => i !== 500);
      return url.includes("binance") ? { status: 200, body } : kraken;
    }, NOW);
    expect(series.source).toBe("Kraken ZECUSD");
    await expect(recentHours(async () => ({ status: 200, body: [] }), NOW)).rejects.toThrow();
  });
});
