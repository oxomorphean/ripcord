import { z } from "zod";
import type { Series } from "../series";
import { getJson } from "./fetch";

/** Recent hourly prices, on top of the year that is a file in this repository. */

const HOUR = 3_600_000;
/** The most bars one answer of Binance holds. */
const PAGE = 1_000;

/** Both list a bar as time, open, high, low, close and more. */
const rows = z.array(
  z.tuple([z.number(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown()),
);
type Rows = z.infer<typeof rows>;
type Ask = (url: string) => Promise<{ status: number; body: unknown }>;

function series(source: string, bars: Rows, unit: number): Series {
  const at = (bars[0]?.[0] ?? NaN) * unit;
  // Every place in the list stands for an hour, so a missing one would shift all that follow.
  if (bars.length < 48 || bars.some((bar, i) => bar[0] * unit !== at + i * HOUR))
    throw new Error("broken_history");
  return {
    source,
    at,
    step: HOUR,
    bars: bars.map((bar) => [Number(bar[2]), Number(bar[3]), Number(bar[4])]),
  };
}

async function read(ask: Ask, url: string): Promise<unknown> {
  const { status, body } = await ask(url);
  if (status !== 200) throw new Error(`status_${status}`);
  return body;
}

/** The last 83 days. */
async function binance(ask: Ask, now: number): Promise<Series> {
  const last = Math.floor(now / HOUR) * HOUR;
  const page = async (from: number) =>
    rows.parse(
      await read(
        ask,
        "https://data-api.binance.vision/api/v3/klines?symbol=ZECUSDT&interval=1h" +
          `&startTime=${from}&limit=${PAGE}`,
      ),
    );
  const pages = [page(last - (2 * PAGE - 1) * HOUR), page(last - (PAGE - 1) * HOUR)];
  return series("Binance ZECUSDT", (await Promise.all(pages)).flat(), 1);
}

/** The last 30 days, for hosts in countries that Binance does not answer. */
async function kraken(ask: Ask): Promise<Series> {
  const body = await read(ask, "https://api.kraken.com/0/public/OHLC?pair=ZECUSD&interval=60");
  const { result } = z.looseObject({ result: z.record(z.string(), z.unknown()) }).parse(body);
  const [pair] = Object.entries(result).filter(([name]) => name !== "last");
  return series("Kraken ZECUSD", rows.parse(pair?.[1]), 1_000);
}

export async function recentHours(ask: Ask = getJson, now = Date.now()): Promise<Series> {
  return binance(ask, now).catch(() => kraken(ask));
}
