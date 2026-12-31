import { recentHours } from "@/lib/server/history";
import { answer, shared } from "@/lib/server/http";
import { Refusal } from "@/lib/refusal";
import type { Series } from "@/lib/series";

export const dynamic = "force-dynamic";

const FRESH_MS = 120_000;
let kept: { at: number; series: Series } | null = null;
let asking: Promise<Series> | null = null;

export function GET() {
  return answer(async () => {
    if (kept && Date.now() - kept.at < FRESH_MS) return shared(kept.series, 60);
    asking ??= recentHours().finally(() => (asking = null));
    try {
      kept = { at: Date.now(), series: await asking };
    } catch {
      // Older hours are still true. They only end a little earlier.
      if (!kept) throw new Refusal("no_history", 503);
    }
    return shared(kept.series, 60);
  });
}
