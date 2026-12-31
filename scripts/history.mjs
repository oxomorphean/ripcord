// Rebuilds public/year.json (hourly) and public/days/*.json (one-minute) from Binance's public data.
// node scripts/history.mjs
import { mkdirSync, writeFileSync } from "node:fs";
const HOUR = 3_600_000;
const MINUTE = 60_000;
const BASE = "https://data-api.binance.vision/api/v3/klines?symbol=ZECUSDT";
async function klines(interval, start, count) {
  const step = interval === "1h" ? HOUR : MINUTE;
  const pages = Array.from({ length: Math.ceil(count / 1000) }, (_, i) => start + i * 1000 * step);
  const rows = [];
  for (let i = 0; i < pages.length; i += 4) {
    const batch = await Promise.all(
      pages.slice(i, i + 4).map(async (from) => {
        const response = await fetch(`${BASE}&interval=${interval}&startTime=${from}&limit=1000`);
        if (!response.ok) throw new Error(`Binance answered ${response.status}`);
        return response.json();
      }),
    );
    rows.push(...batch.flat());
  }
  const seen = new Map(rows.map((row) => [row[0], row]));
  return [...seen.values()]
    .filter((row) => row[0] < start + count * step)
    .sort((a, b) => a[0] - b[0])
    .map((row) => [row[0], Number(row[2]), Number(row[3]), Number(row[4])]);
}
const compact = (rows, step) => {
  const at = rows[0][0];
  rows.forEach((row, i) => {
    if (row[0] !== at + i * step) throw new Error(`gap at ${new Date(row[0]).toISOString()}`);
  });
  return { source: "Binance ZECUSDT", at, step, bars: rows.map(([, h, l, c]) => [h, l, c]) };
};
mkdirSync("public/days", { recursive: true });
const end = Math.floor(Date.now() / HOUR) * HOUR;
writeFileSync(
  "public/year.json",
  JSON.stringify(compact(await klines("1h", end - 8760 * HOUR, 8760), HOUR)),
);
const days = {
  "2026-02-05": "2026-02-05T18:00Z",
  "2026-06-05": "2026-06-05T00:00Z",
  "2026-08-22": "2026-08-22T00:00Z",
  "2026-12-04": "2026-12-04T18:00Z",
};
for (const [name, from] of Object.entries(days))
  writeFileSync(
    `public/days/${name}.json`,
    JSON.stringify(compact(await klines("1m", Date.parse(from), 960), MINUTE)),
  );
