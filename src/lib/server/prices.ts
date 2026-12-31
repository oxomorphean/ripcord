import { z } from "zod";
import { combine, type Quote, type Reading } from "../engine";
import { DOLLARS, ZEC } from "../plan";
import { getJson } from "./fetch";

/** Four public sources, none of which needs a key. */
interface Source {
  name: string;
  every: number;
  read(now: number): Promise<{ price: number; at: number }>;
}

const decimal = z.coerce.number().positive().finite();

const tokenList = z.array(
  z.looseObject({ assetId: z.string(), price: z.number(), priceUpdatedAt: z.string() }),
);

async function body(url: string): Promise<unknown> {
  const { status, body } = await getJson(url, { timeoutMs: 5_000 });
  if (status !== 200) throw new Error(`status_${status}`);
  return body;
}

export const SOURCES: Source[] = [
  {
    name: "Binance",
    every: 4_000,
    async read() {
      const raw = z
        .looseObject({ lastPrice: decimal, closeTime: z.number() })
        .parse(
          await body("https://data-api.binance.vision/api/v3/ticker/24hr?symbol=ZECUSDT&type=MINI"),
        );
      return { price: raw.lastPrice, at: raw.closeTime };
    },
  },
  {
    name: "Coinbase",
    every: 4_000,
    async read() {
      const raw = z
        .looseObject({ price: decimal, time: z.string() })
        .parse(await body("https://api.exchange.coinbase.com/products/ZEC-USD/ticker"));
      return { price: raw.price, at: Date.parse(raw.time) };
    },
  },
  {
    name: "Kraken",
    every: 4_000,
    async read(now) {
      const raw = z
        .looseObject({
          result: z.record(z.string(), z.looseObject({ a: z.array(decimal), b: z.array(decimal) })),
        })
        .parse(await body("https://api.kraken.com/0/public/Ticker?pair=ZECUSD"));
      const [pair] = Object.values(raw.result);
      // Kraken gives no time, so the middle of the live book stands for now.
      return { price: (pair.a[0] + pair.b[0]) / 2, at: now };
    },
  },
  {
    name: "NEAR Intents",
    every: 30_000,
    async read() {
      const list = tokenList.parse(await body("https://1click.chaindefuser.com/v0/tokens"));
      const token = list.find((entry) => entry.assetId === ZEC.assetId);
      if (!token) throw new Error("no_zec");
      return { price: token.price, at: Date.parse(token.priceUpdatedAt) };
    },
  },
];

/** A source slower than this is not waited for, as long as the others agree on a price. */
const PATIENCE_MS = 1_500;

/** Keeps the last quote of each source and refreshes only what is due. */
export class PriceFeed {
  private quotes = new Map<string, Quote>();
  private asked = new Map<string, number>();
  private inflight: Promise<Reading> | null = null;

  constructor(
    private readonly sources = SOURCES,
    private readonly clock: () => number = Date.now,
    private readonly patienceMs = PATIENCE_MS,
  ) {}

  read(): Promise<Reading> {
    this.inflight ??= this.refresh().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private async refresh(): Promise<Reading> {
    const now = this.clock();
    const all = Promise.all(
      this.sources.map(async (source) => {
        if (now - (this.asked.get(source.name) ?? -Infinity) < source.every) return;
        this.asked.set(source.name, now);
        try {
          const { price, at } = await source.read(now);
          // A clock ahead of ours must not make a price look fresh for longer.
          const quote = { source: source.name, price, at: Math.min(at, this.clock()) };
          // An answer that was overtaken by a newer one says nothing about now.
          if (quote.at >= (this.quotes.get(source.name)?.at ?? 0))
            this.quotes.set(source.name, quote);
        } catch {
          // The last quote stays until it goes stale.
        }
      }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise((done) => (timer = setTimeout(done, this.patienceMs)));
    await Promise.race([all, enough]);
    clearTimeout(timer);
    const soon = combine([...this.quotes.values()], this.clock());
    if (soon.price !== null) return soon;
    await all;
    return combine([...this.quotes.values()], this.clock());
  }
}

export const ASSETS = { zec: ZEC, dollars: DOLLARS };
