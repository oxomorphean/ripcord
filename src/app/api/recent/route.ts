import { z } from "zod";
import { getJson } from "@/lib/server/fetch";
import { answer, reply } from "@/lib/server/http";
import { Refusal } from "@/lib/server/service";

export const dynamic = "force-dynamic";

const rows = z.array(
  z.tuple([z.number(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown()),
);
let kept: { at: number; body: unknown } | null = null;
let asking: Promise<unknown> | null = null;

/** The last 40 days by the hour. The year behind it is a file in this repository. */
async function ask(): Promise<unknown> {
  const { status, body } = await getJson(
    "https://data-api.binance.vision/api/v3/klines?symbol=ZECUSDT&interval=1h&limit=960",
  );
  if (status !== 200) throw new Refusal("no_history", 503);
  const bars = rows.parse(body);
  const result = {
    source: "Binance ZECUSDT",
    at: bars[0][0],
    step: 3_600_000,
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
