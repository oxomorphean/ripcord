import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNearMock, type NearMock } from "../scripts/near-mock";
import { MOCK_KEY } from "../scripts/mock-key";
import { checkZcash } from "@/lib/address";
import type { Swaps } from "@/lib/hold";
import { LocalDesk } from "@/lib/local";
import { zecToAtomic } from "@/lib/plan";
import type { PlanRecord } from "@/lib/record";
import { readSentence } from "@/lib/sentence";
import { OneClick } from "@/lib/server/oneclick";
import { PriceFeed } from "@/lib/server/prices";
import { SwapRelay } from "@/lib/server/swaps";
import { isSigned, readOffer } from "@/lib/signed";
import { shieldedAddress } from "./zcash";

const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

let mock: NearMock;
let price: number | null;
/** What the stand-in quotes, when that should differ from the market. */
let quoted: number | null;
let now: number;
/** What the chain says came in, when that should differ from what NEAR reports. */
let arrived: bigint | null;
let shelf: Map<string, string>;

beforeEach(async () => {
  price = 1000;
  quoted = null;
  arrived = null;
  now = Date.now();
  shelf = new Map();
  mock = await startNearMock({ price: () => quoted ?? price ?? 0 });
});
afterEach(() => mock.close());

/** Every desk in one test shares the browser's storage and its lock, like tabs do. */
let turn: Promise<unknown> = Promise.resolve();
function build(key?: string) {
  const relay = new SwapRelay(new OneClick(key, mock.url));
  return new LocalDesk({
    storage: {
      getItem: (name) => shelf.get(name) ?? null,
      setItem: (name, value) => void shelf.set(name, value),
      removeItem: (name) => void shelf.delete(name),
    },
    lock: (work) => {
      const mine = turn.catch(() => {}).then(work);
      turn = mine;
      return mine;
    },
    price: async () => price,
    cost: async () => 0.8,
    check: (zec, into) => new OneClick(key, mock.url).estimate(zecToAtomic(zec), into, price),
    swaps: {
      firm: async (amount, into, pair, room) =>
        readOffer(
          await relay.firm(amount, into, pair, room),
          { amount, into, pair, room },
          MOCK_KEY,
        ),
      status: (address) => relay.status(address),
      submit: (address, tx) => relay.submit(address, tx),
    },
    confirm: async (tx, { sales }) => ({
      block: 77,
      amount: arrived ?? BigInt(sales.find((sale) => sale.tx === tx)!.received!),
    }),
    clock: () => now,
    id: () => crypto.randomUUID(),
  });
}
const peek = (desk: LocalDesk) => desk.peek()!;
const plan = (text: string) => readSentence(`${text} to ${ADDRESS}`, 1000).plan;
async function pass(desk: LocalDesk, times: number, seconds = 5) {
  for (let i = 0; i < times; i += 1) {
    now += seconds * 1000;
    await desk.read();
  }
}

const hold = (desk: LocalDesk, text = "10 ZEC, stop at 850") => desk.hold(plan(text), HOME);
const fall = async (desk: LocalDesk, to = 840) => {
  price = to;
  await pass(desk, 6);
};

describe("a plan that leaves the ZEC in the wallet", () => {
  it("asks when the level breaks, and lands once the owner has paid", async () => {
    const desk = build();
    await hold(desk);
    expect(peek(desk)).toMatchObject({ life: "watching", wallet: true, practice: false });
    expect(mock.swaps.size).toBe(0);
    await fall(desk);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "ask", zec: "10", offer: null });

    const { offer } = (await desk.offer()).sales[0];
    // A second click gets the same address, so it cannot be paid twice by mistake.
    expect((await desk.offer()).sales[0].offer).toEqual(offer);
    expect([...mock.swaps.keys()]).toEqual([offer!.address]);
    expect(mock.swaps.get(offer!.address)).toMatchObject({
      recipient: ADDRESS.toLowerCase(),
      refundTo: HOME,
      amount: 1_000_000_000n,
      confidential: false,
    });

    await desk.paid(offer!.address, "f".repeat(64));
    await vi.waitFor(() => expect(mock.swaps.get(offer!.address)!.tx).toBe("f".repeat(64)));
    await pass(desk, 2, 10);
    expect(peek(desk).sales[0].stage).toBe("paying");
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 4, 10);
    const after = peek(desk);
    expect(after.life).toBe("done");
    expect(after.sales[0]).toMatchObject({ stage: "landed", block: 77 });
    expect(Number(after.sales[0].dollars)).toBeCloseTo(8332.8, 0);
  });

  it("is over once steps on both sides together have sold everything", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at -10%, the rest at -20%, half at +10%, the rest at +20%");
    for (const [i, to] of [890, 1110].entries()) {
      await fall(desk, to);
      const { offer } = (await desk.offer()).sales[i];
      mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
      await pass(desk, 4, 10);
    }
    expect(peek(desk)).toMatchObject({ left: "0", life: "done" });
    expect(mock.payouts).toHaveLength(2);
  });

  it("notices a payment nobody told it about, even to an older address", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const first = (await desk.offer()).sales[0].offer!.address;
    now += 5 * 60_000;
    const second = (await desk.offer()).sales[0].offer!.address;
    expect(second).not.toBe(first);
    mock.swaps.get(first)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({ life: "done" });
    expect(mock.payouts).toHaveLength(1);
  });

  it("asks again when an announced payment never shows up", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, null);
    await pass(desk, 4, 1_000);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "ask", code: "payment_not_seen" });
  });

  it("lets go of a payment the wallet did send, once no block can take it any more", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, "c".repeat(64));
    const wait = async (times: number) => {
      for (let i = 0; i < times; i += 1) {
        // NEAR only heard of it from this page, which proves nothing.
        mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
        await pass(desk, 1, 1_000);
      }
    };
    // Forty blocks take 50 minutes on average, and now and then half an hour more.
    await wait(6);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "paying", unseen: null });
    await wait(3);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "ask", code: "payment_lost" });
  });

  it("gives a stop more room to land than a target", async () => {
    const least = async (text: string, to: number) => {
      price = 1000;
      shelf.clear();
      const desk = build();
      await hold(desk, text);
      await fall(desk, to);
      const { offer } = (await desk.offer()).sales[0];
      return Number(offer!.least) / Number(offer!.dollars);
    };
    expect(await least("10 ZEC, stop at 850", 840)).toBeCloseTo(0.9, 6);
    expect(await least("10 ZEC, take profit 1100", 1110)).toBeCloseTo(0.97, 6);
  });

  it("opens the wallet by itself only once, and again when the owner asks", async () => {
    const [one, two] = [build(), build()];
    await hold(one);
    await fall(one);
    await one.offer();
    const opened = await Promise.allSettled([
      one.walletOpen(true, true),
      two.walletOpen(true, true),
    ]);
    expect(opened.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    await expect(two.walletOpen(true)).resolves.toMatchObject({ life: "watching" });
    // A no is an answer. Another tab, or this one after a reload, does not ask by itself again.
    await one.walletOpen(false);
    await expect(two.walletOpen(true, true)).rejects.toMatchObject({ code: "wallet_open" });
    await expect(two.walletOpen(true)).resolves.toMatchObject({ life: "watching" });
  });

  it("finds the payment when the owner says it under a newer address", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const first = (await desk.offer()).sales[0].offer!.address;
    now += 5 * 60_000;
    const second = (await desk.offer()).sales[0].offer!.address;
    await desk.paid(second, null);
    await pass(desk, 2, 10);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "paying", unseen: second });
    mock.swaps.get(first)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({ life: "done" });
    expect(peek(desk).sales[0].stage).toBe("landed");
    await expect(desk.paid("t1nobody", null)).rejects.toThrow("nothing_to_pay");
  });

  it("finds a payment to an address from many offers ago", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const first = (await desk.offer()).sales[0].offer!.address;
    for (let i = 0; i < 6; i += 1) {
      now += 5 * 60_000;
      await desk.offer();
    }
    mock.swaps.get(first)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 10, 10);
    expect(peek(desk).sales[0].stage).toBe("landed");
  });

  it("still sells what broke just before the plan ran out", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at -10%, the rest at -20%, for 1 day");
    now = peek(desk).expiresAt - 60_000;
    price = 890;
    await pass(desk, 6);
    expect(peek(desk).sales).toMatchObject([{ stage: "ask", zec: "5" }]);
    // Its owner needs twenty minutes to get here. A level that breaks meanwhile is too late.
    price = 700;
    await pass(desk, 20, 60);
    expect(peek(desk)).toMatchObject({ life: "watching", sales: [{ stage: "ask" }] });
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({ life: "done", left: "5", sales: [{ stage: "landed" }] });
  });

  it("lets go of a question that nobody answered for a day", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, stop at 850, for 1 day");
    now = peek(desk).expiresAt - 60_000;
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    now += 25 * 3_600_000;
    await pass(desk, 2);
    expect(peek(desk)).toMatchObject({ life: "done", sales: [], stray: offer!.address });
  });

  it("sells nothing new after it was stopped, and still names the open address", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell 30% at 900, 30% at 850, the rest at 700");
    await fall(desk, 890);
    const paid = (await desk.offer()).sales[0].offer!.address;
    await desk.paid(paid, "a".repeat(64));
    await fall(desk, 840);
    const open = (await desk.offer()).sales[1].offer!.address;
    expect((await desk.stop()).stray).toBe(open);
    // The payment is still on its way, and the last level breaks meanwhile.
    price = 650;
    await pass(desk, 6, 10);
    expect(peek(desk)).toMatchObject({ life: "watching", stray: open, crossedAt: null });
    expect(peek(desk).sales).toHaveLength(1);
    expect(peek(desk).price).toBe(650);
    await expect(desk.sell()).rejects.toThrow("nothing_to_sell");
    mock.swaps.get(paid)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({ life: "done", stray: open });
  });

  it("says so when 1Click sends the ZEC back", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "REFUNDED";
    await pass(desk, 2, 10);
    expect(peek(desk)).toMatchObject({ life: "review", code: "refunded", sales: [{ way: null }] });
    // The owner still holds the ZEC and can sell it after all, through a new address.
    expect(await desk.again()).toMatchObject({ life: "watching", sales: [{ stage: "ask" }] });
    const next = (await desk.offer()).sales[0].offer!;
    expect(next.address).not.toBe(offer!.address);
    mock.swaps.get(next.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({ life: "done", sales: [{ stage: "landed" }] });
    await expect(desk.again()).rejects.toThrow("nothing_to_sell");
  });

  it("leaves a day to answer when it is sold again just before the plan ends", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at -15%, the rest at -60%, for 3 days");
    const end = peek(desk).expiresAt;
    await fall(desk);
    const first = (await desk.offer()).sales[0].offer!;
    mock.swaps.get(first.address)!.state = "REFUNDED";
    await pass(desk, 2, 10);
    now = end - 60_000;
    await desk.again();
    const { address } = (await desk.offer()).sales[0].offer!;
    // The wallet answers when the plan is already over.
    await pass(desk, 12, 10);
    expect(now).toBeGreaterThan(end);
    await desk.paid(address, "f".repeat(64));
    expect(peek(desk).sales[0]).toMatchObject({ stage: "paying" });
  });

  it("leaves a day to answer after a payment that got lost, too", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, stop at 850, for 1 day");
    now = peek(desk).expiresAt - 3_600_000;
    await fall(desk);
    await pass(desk, 22, 3600);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, "c".repeat(64));
    for (let i = 0; i < 10; i += 1) {
      mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
      await pass(desk, 1, 1_000);
    }
    expect(peek(desk)).toMatchObject({
      life: "watching",
      sales: [{ stage: "ask", code: "payment_lost" }],
    });
  });

  it("shows the dollars that the chain shows, not the ones NEAR reported", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    arrived = 8_123_450_000_000_000_000_000n;
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk)).toMatchObject({
      life: "done",
      sales: [{ stage: "landed", block: 77, dollars: "8123.45" }],
    });
  });

  it("keeps NEAR's signed quote for the addresses that may have been paid of late", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    for (let i = 0; i < 5; i += 1) {
      await desk.offer();
      now += 5 * 60_000;
    }
    const kept = JSON.parse(shelf.get("ripcord.local")!) as PlanRecord;
    const { offers } = kept.sales[0];
    expect(offers.map((offer) => Boolean(offer.proof))).toEqual([false, false, true, true, true]);
    for (const { address, proof } of offers.slice(-3)) {
      expect(proof!.quote.depositAddress).toBe(address);
      expect(await isSigned(proof!, MOCK_KEY)).toBe(true);
    }
  });

  it("does not offer to sell again when a swap failed and nobody said that the ZEC is back", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "FAILED";
    await pass(desk, 2, 10);
    expect(peek(desk).sales[0]).toMatchObject({
      stage: "paying",
      code: "swap_failed",
      returned: 0,
    });
    expect(await isSigned(peek(desk).sales[0].proof!, MOCK_KEY)).toBe(true);
    expect(peek(desk).sales[0].proof!.quote.depositAddress).toBe(offer!.address);
    await expect(desk.again()).rejects.toThrow("nothing_to_sell");
    // Nothing more comes within the hour, so the plan ends and the proof stays.
    await pass(desk, 40, 100);
    expect(peek(desk)).toMatchObject({ life: "review", code: "swap_failed" });
    expect(peek(desk).sales[0].proof).not.toBeNull();
    await expect(desk.again()).rejects.toThrow("nothing_to_sell");
  });

  it("notices when a failed swap is refunded after all", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "FAILED";
    await pass(desk, 10, 60);
    mock.swaps.get(offer!.address)!.state = "REFUNDED";
    await pass(desk, 2, 10);
    expect(peek(desk)).toMatchObject({ life: "review", code: "refunded" });
    expect(await desk.again()).toMatchObject({ sales: [{ stage: "ask" }] });
  });

  it("does not wake the other levels of a stopped plan to sell again", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at 900, the rest at 700");
    await fall(desk, 890);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, null);
    await desk.stop();
    mock.swaps.get(offer!.address)!.state = "REFUNDED";
    await pass(desk, 3, 10);
    expect(peek(desk)).toMatchObject({ life: "review", code: "refunded" });
    await expect(desk.again()).rejects.toThrow("nothing_to_sell");
  });

  it("refuses an offer far under the market", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    quoted = 700;
    await expect(desk.offer()).rejects.toThrow("thin_market");
    expect(peek(desk).sales[0]).toMatchObject({ stage: "ask", offer: null });
    quoted = 835;
    expect((await desk.offer()).sales[0].offer).not.toBeNull();
  });

  it("sells at once when the owner pulls the cord", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at -10%, the rest at -20%");
    const { sales } = await desk.sell();
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ stage: "ask", zec: "10", price: 1000 });
    await expect(desk.sell()).rejects.toThrow("nothing_to_sell");
    await fall(desk, 700);
    expect(peek(desk).sales).toHaveLength(1);
  });

  it("stops without leaving anything behind", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    expect(await desk.stop()).toMatchObject({ life: "done", sales: [] });
  });

  it("takes back a payment that was never made, but not one that was seen", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    expect((await desk.paid(offer!.address, null)).sales[0]).toMatchObject({
      stage: "paying",
      unseen: offer!.address,
    });
    const again = (await desk.unpaid(offer!.address)).sales[0];
    expect(again).toMatchObject({ stage: "ask", unseen: null });
    expect(again.offer!.address).toBe(offer!.address);
    await desk.paid(offer!.address, null);
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 1, 10);
    expect(peek(desk).sales[0]).toMatchObject({ stage: "paying", unseen: null });
    await expect(desk.unpaid(offer!.address)).rejects.toThrow("payment_seen");
  });

  it("names the address that was on screen when it was stopped", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    expect(await desk.stop()).toMatchObject({ life: "done", sales: [], stray: offer!.address });
  });

  it("keeps following a payment that was under way when it was stopped", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, "a".repeat(64));
    expect((await desk.stop()).life).toBe("watching");
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(desk, 5, 10);
    expect(peek(desk).life).toBe("done");
    expect(peek(desk).sales[0].stage).toBe("landed");
  });

  it("asks NEAR for the private shard when it has a key", async () => {
    const desk = build("jwt");
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    expect(mock.swaps.get(offer!.address)!.confidential).toBe(true);
  });

  it("refuses a return address NEAR cannot pay", async () => {
    const desk = build();
    for (const kind of ["zs", "u"] as const) {
      const returnTo = shieldedAddress(kind);
      expect(await checkZcash(returnTo)).toBe(kind === "zs" ? "sapling" : "unified");
      await expect(desk.hold(plan("10 ZEC, stop at 850"), returnTo)).rejects.toThrow(
        "return_shielded",
      );
    }
  });

  it("judges a quote by the last trusted price, not by the one that broke the level", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk, 840); // fires at 840
    await fall(desk, 700); // and the page itself watches it go on to 700
    price = null; // then the sources disagree
    quoted = 700;
    expect((await desk.offer()).sales[0].offer).not.toBeNull();
  });

  it("does not take a quote 19% under the last trusted price", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk, 840);
    await fall(desk, 1000); // recovered before the owner came
    price = null;
    quoted = 815;
    await expect(desk.offer()).rejects.toThrow("thin_market");
  });

  it("asks for a new quote after the clock was put back", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const first = (await desk.offer()).sales[0].offer!;
    now -= 3_600_000;
    await pass(desk, 20, 30); // ten minutes go by
    price = 600;
    const second = (await desk.offer()).sales[0].offer!;
    expect(second.address).not.toBe(first.address);
  });

  it("does not arm a route that keeps more than it would sell at", async () => {
    const desk = build();
    quoted = 910;
    await expect(hold(desk)).rejects.toThrow("route_refused");
    expect(desk.peek()).toBeNull();
  });

  it("lets its owner arm again after a payment that no block took", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    await desk.paid(offer!.address, "a".repeat(64));
    const swap = mock.swaps.get(offer!.address)!;
    for (let i = 0; i < 48; i += 1) {
      swap.state = "KNOWN_DEPOSIT_TX";
      await pass(desk, 1, 1800);
    }
    await desk.stop();
    price = 1000;
    await expect(hold(desk)).resolves.toMatchObject({ life: "watching" });
  });

  it("selling again does not move the end of a plan whose levels are still open", async () => {
    const desk = build();
    await hold(desk, "10 ZEC, sell half at 900, the rest at 700, for 1 day");
    const end = peek(desk).expiresAt;
    await fall(desk, 890);
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "REFUNDED";
    await pass(desk, 2, 10);
    now = end - 3_600_000;
    await desk.again();
    now = end + 3_600_000;
    await fall(desk, 690);
    // The 700 level belongs to a plan that is over.
    expect(peek(desk).sales.filter((sale) => sale.exit === 1)).toHaveLength(0);
  });

  it("one print that nobody repeats sells nothing", async () => {
    let down = false;
    let print = 1000;
    const source = (name: string) => ({
      name,
      every: 4_000,
      read: async () => {
        if (down) throw new Error("exchange is down");
        return { price: print, at: now };
      },
    });
    const feed = new PriceFeed([source("a"), source("b"), source("c")], () => now, 50);
    const desk = build();
    await hold(desk);
    const look = async () => {
      now += 5_000;
      price = (await feed.read()).price;
      await desk.read();
    };
    await look();
    print = 845; // one wick, seen once
    await look();
    down = true; // and then no exchange answers for 25 seconds
    for (let i = 0; i < 5; i += 1) await look();
    expect(peek(desk).sales).toHaveLength(0);
  });
});

describe("what the server hears", () => {
  it("nothing until the owner sells, and nothing about a level even then", async () => {
    const heard: unknown[] = [];
    const desk = build();
    const parts = (desk as unknown as { parts: { swaps: Swaps } }).parts;
    parts.swaps = new Proxy(parts.swaps, {
      get: (target, name: keyof Swaps) =>
        typeof target[name] === "function"
          ? (...args: unknown[]) => {
              heard.push([name, args]);
              return (target[name] as (...a: unknown[]) => unknown).apply(target, args);
            }
          : target[name],
    });
    await desk.hold(plan("10 ZEC, stop at 851.37"), HOME);
    await pass(desk, 5);
    price = 840;
    await pass(desk, 6);
    expect(heard).toEqual([]);
    await desk.offer();
    await pass(desk, 3, 10);
    const said = JSON.stringify(heard, (_, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    expect(heard.length).toBeGreaterThan(3);
    expect(said).toContain("1000000000");
    expect(said).not.toContain("851");
    expect(shelf.get("ripcord.local")).toContain("851.37");
  });
});

describe("two tabs and reloads", () => {
  it("sell once and share one address", async () => {
    const [left, right] = [build(), build()];
    await left.hold(plan("10 ZEC, stop at 850"), HOME);
    price = 840;
    for (let i = 0; i < 6; i += 1) {
      now += 5_000;
      await Promise.all([left.read(), right.read()]);
    }
    expect(peek(right).sales).toHaveLength(1);
    const [one, two] = await Promise.all([left.offer(), right.offer()]);
    expect(one.sales[0].offer!.address).toBe(two.sales[0].offer!.address);
    expect(mock.swaps.size).toBe(1);
  });

  it("remember that a wallet window was open", async () => {
    const desk = build();
    await desk.hold(plan("10 ZEC, stop at 850"), HOME);
    await desk.sell();
    await desk.offer();
    await desk.walletOpen(true);
    expect(peek(build()).sales[0].walletOpen).toBe(true);
    await desk.walletOpen(false);
    expect(peek(build()).sales[0].walletOpen).toBe(false);
  });

  it("never replace a plan that is watching real ZEC", async () => {
    await build().hold(plan("10 ZEC, stop at 850"), HOME);
    await expect(build().practise(plan("1 ZEC, stop at 900"))).rejects.toThrow("already_armed");
    expect(peek(build()).plan.amount).toBe(10);
  });

  it("does not let an old tab delete the plan armed since in another", async () => {
    const [a, b] = [build(), build()];
    await hold(a);
    await a.stop();
    expect(b.peek()).toMatchObject({ life: "done" }); // B shows "Done" and stops polling
    const old = b.peek()!.id;
    await a.drop(old); // "New plan" in A
    await hold(a, "10 ZEC, stop at 900");
    await b.drop(old); // "New plan" in B, an hour later
    expect(a.peek()).toMatchObject({ life: "watching" });
  });

  it("does not bring a dropped plan back when a pass was under way", async () => {
    const desk = build();
    await hold(desk);
    await fall(desk);
    const { offer } = (await desk.offer()).sales[0];
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    const going = desk.read(); // has loaded the record and waits for the network
    await new Promise((done) => setTimeout(done, 0));
    await Promise.all([desk.drop(desk.peek()!.id), going]);
    expect(desk.peek()).toBeNull();
  });
});

describe("a practice price drop", () => {
  const noAddress = (text: string) => readSentence(text, 1000).plan;

  it("runs the whole path to dollars without an address", async () => {
    const desk = build();
    await desk.practise(noAddress("12 ZEC, sell half at -10%, the rest at -20%"));
    await desk.drill();
    await pass(desk, 60, 2);
    const after = peek(desk);
    expect(after.sales.map((sale) => sale.stage)).toEqual(["landed", "landed"]);
    expect(after.life).toBe("done");
    expect(after.drill).toBe(false);
    // Sold near its own level, not at the bottom of the made-up move.
    expect(Number(after.sales[0].dollars)).toBeGreaterThan(6 * 880);
    expect(Number(after.sales[1].dollars)).toBeGreaterThan(6 * 780);
  });

  it("lifts the price when the plan only has a target", async () => {
    const desk = build();
    await desk.practise(noAddress("5 ZEC, take profit 1300"));
    await desk.drill();
    await pass(desk, 40, 2);
    expect(peek(desk).life).toBe("done");
  });
});

describe("practice", () => {
  it("runs without a key and never calls anyone", async () => {
    const desk = build();
    const view = await desk.practise(plan("10 ZEC, stop at 850"));
    expect(view).toMatchObject({ practice: true, life: "watching" });
    price = 840;
    await pass(desk, 16);
    expect(peek(desk)).toMatchObject({
      life: "done",
      sales: [{ stage: "landed", dollars: "8332.8", tx: null }],
    });
    expect(mock.calls).toHaveLength(0);
  });
  it("holds still while no price can be trusted", async () => {
    const desk = build();
    await desk.practise(plan("10 ZEC, stop at 850"));
    price = null;
    await pass(desk, 10);
    expect(peek(desk).sales).toHaveLength(0);
    await expect(desk.practise(plan("10 ZEC, stop at 850"))).rejects.toMatchObject({
      code: "no_price",
    });
  });
});

describe("what the route costs", () => {
  it("is counted against the market, not against NEAR's own slower price", async () => {
    const oneclick = new OneClick(undefined, mock.url);
    quoted = 990;
    const near = await oneclick.estimate(zecToAtomic(10), "USDT");
    const market = await oneclick.estimate(zecToAtomic(10), "USDT", 1000);
    expect(near.dollars).toBe(market.dollars);
    expect(market.cost).toBeCloseTo((1 - market.dollars / 10_000) * 100, 6);
    expect(market.cost).toBeGreaterThan(near.cost);
  });
});
