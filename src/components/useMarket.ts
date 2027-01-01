import { useEffect, useMemo, useState } from "react";
import type { Candle } from "@/lib/backtest";
import { api } from "@/lib/client";
import { file, merge, toCandles } from "@/lib/series";
import { PRICE_MS, type MarketView } from "@/lib/view";

/** The price now, and the year before it. Every open page asks at the same pace, plan or no plan. */
export function useMarket() {
  const [market, setMarket] = useState<MarketView | null>(null);
  /** How many times in a row the server had no answer. */
  const [misses, setMisses] = useState(0);
  const [year, setYear] = useState<Candle[]>([]);
  const [recent, setRecent] = useState<Candle[]>([]);

  useEffect(() => {
    let gone = false;
    void file("/year.json")
      .then((series) => !gone && setYear(toCandles(series)))
      .catch(() => {});
    const load = () =>
      file("/api/recent")
        .then((series) => !gone && setRecent(toCandles(series)))
        .catch(() => {});
    void load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let gone = false;
    const poll = () => {
      if (document.visibilityState !== "visible") return;
      void api
        .market()
        .then((next) => {
          if (gone) return;
          setMarket(next);
          setMisses(0);
        })
        .catch(() => !gone && setMisses((known) => known + 1));
    };
    poll();
    const timer = setInterval(poll, PRICE_MS);
    // Opened in the background, it has no price yet when somebody comes to look.
    document.addEventListener("visibilitychange", poll);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  const candles = useMemo(() => merge(year, recent), [year, recent]);
  return {
    market,
    candles,
    price: market?.price ?? candles.at(-1)?.[3] ?? null,
    /** The last price known is only good for the picture. One lost answer is nothing yet. */
    blind: misses >= 3 || market?.price === null,
  };
}
