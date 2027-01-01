import { describe, expect, it } from "vitest";
import { freshAddress } from "../scripts/near-mock";
import type { Swaps, SwapStatus } from "@/lib/hold";
import { LocalDesk } from "@/lib/local";
import type { PlanRecord } from "@/lib/record";
import { OFFER_FRESH_MS } from "@/lib/sale";
import { readSentence } from "@/lib/sentence";

const TO = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";
const PLANS = [
  "12 ZEC, sell if it drops 10%",
  "12 ZEC, sell half at -5%, the rest at -12%",
  "7.77 ZEC, trailing stop 8%",
  "3 ZEC, stop 900, take profit 1100",
  "8 ZEC, sell half at -5%, the rest at -12%, half at +5%, the rest at +12%",
];

interface Swap {
  amount: bigint;
  out: string;
  state: SwapStatus["state"];
  /** 1Click notices a payment only once the chain has it, minutes after it was sent. */
  noticedAt?: number;
}

/** A page, its owner and 1Click, with a network that fails and an owner who forgets to say so. */
async function run(seed: number) {
  let s = seed;
  const random = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const chance = (part: number) => random() < part;
  let now = 1_800_000_000_000;
  let price = 1000;
  let calm = false;
  const lost = () => {
    if (!calm && chance(0.2)) throw new Error("no network");
  };
  const swaps = new Map<string, Swap>();
  const paid = new Set<string>();
  /** Which sale each payment was for. */
  const paidFor = new Map<string, number>();
  let again = 0;
  let less = 0;
  const shelf = new Map<string, string>();
  /** Sales the page already knows are paid. */
  const settled = new Set<number>();

  const click: Swaps = {
    async firm(amount) {
      lost();
      const address = freshAddress();
      const out = ((amount * BigInt(Math.round(price * 0.995 * 100))) / 100n) * 10n ** 10n;
      swaps.set(address, { amount, out: String(out), state: "unpaid" });
      lost();
      return {
        address,
        amountOut: String(out),
        minOut: String((out * 97n) / 100n),
        seconds: 460,
        proof: { quoteRequest: {}, quote: {}, timestamp: "", signature: "" },
      };
    },
    async status(address) {
      lost();
      const { state, out } = swaps.get(address)!;
      return { state, amountOut: out, tx: state === "done" ? `0x${"ab".repeat(32)}` : null };
    },
    async submit() {
      lost();
    },
  };
  const open = () =>
    new LocalDesk({
      storage: {
        getItem: (name) => shelf.get(name) ?? null,
        setItem: (name, value) => void shelf.set(name, value),
        removeItem: (name) => void shelf.delete(name),
      },
      lock: (work) => work(),
      price: async () => {
        lost();
        return price;
      },
      check: async () => ({ cost: 0.5 }),
      cost: async () => 0.5,
      swaps: click,
      confirm: async (tx, { sales }) => {
        lost();
        return { block: 9, amount: BigInt(sales.find((sale) => sale.tx === tx)!.received!) };
      },
      clock: () => now,
      id: () => "one",
    });
  const record = () => JSON.parse(shelf.get("ripcord.local")!) as PlanRecord;

  calm = true;
  let desk = open();
  const { plan } = readSentence(`${PLANS[seed % PLANS.length]} to ${TO}`, price);
  await desk.hold(plan, HOME);
  calm = false;
  const held = BigInt(record().held);
  let stopped = false;

  const check = () => {
    const { sales, remaining } = record();
    const sold = sales.reduce(
      (sum, sale) => sum + BigInt(sale.amount) + BigInt(sale.spared ?? 0),
      0n,
    );
    if (stopped) expect(sold + BigInt(remaining)).toBeLessThanOrEqual(held);
    else expect(sold + BigInt(remaining)).toBe(held);
    for (const exit of new Set(paidFor.values())) {
      const standing = [...paidFor].filter(
        ([address, sale]) => sale === exit && swaps.get(address)!.state !== "refunded",
      );
      // Selling again is only for ZEC that came back.
      expect(standing.length).toBeLessThanOrEqual(1);
    }
    for (const sale of sales) {
      for (const offer of sale.offers)
        expect(swaps.get(offer.address)!.amount).toBe(BigInt(offer.amount!));
      // What counts is what was paid, also when the sale had become smaller meanwhile.
      const bought = sale.offers.find((offer) => offer.address === sale.paid?.address);
      if (bought) expect(sale.amount).toBe(bought.amount);
      // Asking again for a sale that was paid is how an owner would lose money.
      if (settled.has(sale.exit)) expect(sale.stage).not.toBe("ask");
      if (sale.paid) settled.add(sale.exit);
      sale.offers.slice(1).forEach((offer, i) => {
        if (offer.amount !== sale.offers[i].amount) return;
        expect(offer.at - sale.offers[i].at).toBeGreaterThanOrEqual(OFFER_FRESH_MS);
      });
      if (sale.stage === "landed") {
        const swap = swaps.get(sale.paid!.address)!;
        expect(swap.state).toBe("done");
        expect(sale.received).toBe(swap.out);
      }
    }
  };

  for (let turn = 0; turn < 90; turn += 1) {
    now += 2_000 + Math.floor(random() * 20_000);
    price = Math.min(1400, Math.max(600, price * (1 + (random() - 0.52) * 0.03)));
    // The chain moves on its own.
    for (const swap of swaps.values())
      if (swap.state === "unpaid" && swap.noticedAt && swap.noticedAt <= now) swap.state = "moving";
    for (const swap of swaps.values())
      if (swap.state === "failed" && chance(0.2)) swap.state = "refunded";
      else if (swap.state === "moving" && chance(0.15))
        swap.state = chance(0.7) ? "done" : chance(0.5) ? "refunded" : "failed";
    if (chance(0.1)) desk = open();
    await desk.read().catch(() => {});
    const view = desk.peek()!;
    const ask = view.sales.find((sale) => sale.stage === "ask");
    const returned = view.sales.find((sale) => sale.code === "refunded");
    if (returned && chance(0.3)) {
      if (await desk.again().catch(() => null)) {
        settled.delete(returned.exit);
        again += 1;
      }
    } else if (ask?.offer && !paid.has(ask.offer.address) && chance(0.4)) {
      // An owner never pays twice for one sale, so the page must not ask them to.
      const { offers } = record().sales.find((sale) => sale.stage === "ask")!;
      const before = offers.filter((offer) => paid.has(offer.address));
      if (!before.length) {
        paid.add(ask.offer.address);
        paidFor.set(ask.offer.address, ask.exit);
        swaps.get(ask.offer.address)!.noticedAt = now + random() * 8 * 60_000;
        if (chance(0.6))
          await desk.paid(ask.offer.address, chance(0.5) ? "ab".repeat(32) : null).catch(() => {});
      }
    } else if (ask?.offer && !paid.has(ask.offer.address) && chance(0.1)) {
      // Said by mistake, and taken back.
      await desk.paid(ask.offer.address, null).catch(() => {});
      if (chance(0.5)) await desk.read().catch(() => {});
      // Refused if an earlier address turns out to be paid meanwhile, and rightly so.
      const back = await desk.unpaid(ask.offer.address).catch(() => null);
      if (back) settled.delete(ask.exit);
    } else if (ask?.offer && chance(0.3)) {
      // Paid an earlier address, and says so only once a newer one is on screen.
      const { offers } = record().sales.find((sale) => sale.stage === "ask")!;
      const earlier = offers.slice(0, -1).some((offer) => paid.has(offer.address));
      if (earlier) await desk.paid(ask.offer.address, null).catch(() => {});
    } else if (ask && chance(0.05)) {
      // The wallet turns out to hold less.
      const smaller = await desk.less((Number(ask.zec) * 0.9).toFixed(8)).catch(() => null);
      if (smaller) less += 1;
    } else if (ask && chance(0.5)) await desk.offer().catch(() => {});
    else if (chance(0.02)) await desk.sell().catch(() => {});
    else if (chance(0.004)) {
      await desk.stop().catch(() => {});
      stopped = true;
    }
    check();
  }

  // The network heals and the chain finishes. Whatever was paid has to be found by the page.
  calm = true;
  for (const swap of swaps.values())
    if (swap.state === "failed") swap.state = "refunded";
    else if (swap.state !== "refunded" && (swap.noticedAt || swap.state === "moving"))
      swap.state = "done";
  for (let turn = 0; turn < 40; turn += 1) {
    now += 10_000;
    await desk.read();
  }
  check();
  const end = record();
  const known = new Set(end.sales.flatMap((sale) => sale.offers.map((offer) => offer.address)));
  for (const address of paid)
    if (swaps.get(address)!.state === "refunded") {
      const sale = end.sales.find((x) => x.offers.some((offer) => offer.address === address));
      if (sale) expect(sale).toMatchObject({ stage: "review", code: "refunded" });
    } else if (known.has(address))
      expect(end.sales.find((sale) => sale.paid?.address === address)?.stage).toBe("landed");
    else expect(stopped).toBe(true);
  return { paid: paid.size, sales: end.sales.length, stopped, again, less };
}

describe("selling from the wallet when things go wrong", () => {
  it("keeps every coin accounted for and finds every payment", async () => {
    let paid = 0;
    let stopped = 0;
    let again = 0;
    let less = 0;
    for (let seed = 1; seed <= 600; seed += 1) {
      const end = await run(seed * 7919).catch((error: unknown) => {
        throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
      });
      paid += end.paid;
      stopped += Number(end.stopped);
      again += end.again;
      less += end.less;
    }
    // The runs have to reach the parts that matter, or they prove nothing.
    expect(paid).toBeGreaterThan(300);
    expect(stopped).toBeGreaterThan(20);
    expect(again).toBeGreaterThan(40);
    expect(less).toBeGreaterThan(40);
  });
});
