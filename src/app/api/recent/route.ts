import { z } from "zod";
import { getJson } from "@/lib/server/fetch";
import { answer, reply } from "@/lib/server/http";
import { Refusal } from "@/lib/refusal";

export const dynamic = "force-dynamic";

const rows = z.array(
  z.tuple([z.number(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown()),
);
let kept: { at: number; body: unknown } | null = null;
let asking: Promise<unknown> | null = null;

const HOUR = 3_600_000;
/** The most bars one answer holds. */
const PAGE = 1_000;

async function page(from: number) {
  const { status, body } = await getJson(
    "https://data-api.binance.vision/api/v3/klines?symbol=ZECUSDT&interval=1h" +
      `&startTime=${from}&limit=${PAGE}`,
  );
  if (status !== 200) throw new Refusal("no_history", 503);
  return rows.parse(body);
}

/** The last 83 days by the hour. The year behind it is a file in this repository. */
async function ask(): Promise<unknown> {
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  const pages = [page(now - (2 * PAGE - 1) * HOUR), page(now - (PAGE - 1) * HOUR)];
  const bars = (await Promise.all(pages)).flat();
  // Every place in the list stands for an hour, so a missing one would shift all that follow.
  if (!bars.length || bars.some((bar, i) => bar[0] !== bars[0][0] + i * HOUR))
    throw new Refusal("no_history", 503);
  const result = {
    source: "Binance ZECUSDT",
    at: bars[0][0],
    step: HOUR,
    bars: bars.map((bar) => [Number(bar[2]), Number(bar[3]), Number(bar[4])]),
  };
  kept = { at: Date.now(), body: result };
  return result;
}

export function GET() {
  return answer(async () => {
    if (kept && Date.now() - kept.at < 120_000) return reply(kept.body);
    asking ??= ask().finally(() => (asking = null));
    return reply(await asking);
  });
}
