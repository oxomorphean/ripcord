import { describe, expect, it } from "vitest";
import { arm } from "@/lib/engine";
import { type Dollar } from "@/lib/plan";
import { readSentence } from "@/lib/sentence";
import {
  DeskError,
  type Desk,
  type Operation,
  type PayRequest,
  type SwapRequest,
} from "@/lib/desk";
import { PracticeDesk } from "@/lib/practice";
import type { PlanRecord } from "@/lib/record";
import { advance, sendBack } from "@/lib/runner";
import { newRecord, watch } from "@/lib/sale";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const HOME = "u1home";
const start = 1_800_000_000_000;

function record(text: string, price = 1000): PlanRecord {
  const { plan } = readSentence(`${text} to ${ADDRESS}`, price);
  const made = newRecord("p", plan, price, "agent", start);
  return { ...made, life: "watching", returnTo: HOME };
}

const account = (extra: bigint): PlanRecord["agent"] => ({
  id: "a",
  grant: "g",
  createId: "c",
  submitted: true,
  depositKey: "d",
  depositId: "op",
  depositAddress: HOME,
  minDeposit: null,
  deposits: 1,
  expecting: false,
  depositClosed: false,
  lookAt: 0,
  summary: null,
  acceptedAt: null,
  code: null,
  extra: extra.toString(),
});

/** Small deterministic random source, so a failing run can be repeated. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Mood =
  | "ok"
  | "lost_before"
  | "lost_after"
  | "busy"
  | "refused"
  | "failed_clean"
  | "failed_dirty"
  | "review"
  | "slow";

/** Behaves like the documented API: one key is one operation, whatever happens to the answer. */
class FakeDesk implements Desk {
  readonly practice = false;
  zec: bigint;
  dollars = 0n;
  paid: { asset: string; amount: bigint; to: string }[] = [];
  swaps = 0;
  sentBodies = new Map<string, string>();
  private operations = new Map<string, { op: Operation; polls: number; final: Operation }>();

  constructor(
    held: bigint,
    private readonly mood: () => Mood = () => "ok",
    private readonly price = 850,
  ) {
    this.zec = held;
  }
  async quote(amount: bigint) {
    return this.worth(amount);
  }
  private worth(amount: bigint) {
    return (amount * BigInt(this.price) * 10n ** 10n * 993n) / 1000n;
  }
  private run(
    key: string,
    body: string,
    effect: () => bigint | null,
    undo: () => void,
    tx?: string,
  ) {
    const known = this.sentBodies.get(key);
    if (known !== undefined && known !== body) throw new DeskError("idempotency_conflict", false);
    const seen = this.operations.get(key);
    if (seen) return seen.op;
    const mood = this.mood();
    if (mood === "lost_before") throw new DeskError("no_answer", true, 1000);
    if (mood === "busy") throw new DeskError("rate_limited", true, 3000);
    if (mood === "refused") throw new DeskError("route_unavailable", false);
    this.sentBodies.set(key, body);
    const id = `op_${this.operations.size}`;
    if (mood === "failed_clean") {
      const op: Operation = { id, status: "failed", neverRan: true, code: "wallet_busy" };
      this.operations.set(key, { op, polls: 0, final: op });
      return op;
    }
    const out = effect();
    if (out === null) {
      const op: Operation = { id, status: "failed", code: "insufficient_balance" };
      this.operations.set(key, { op, polls: 0, final: op });
      return op;
    }
    let final: Operation = { id, status: "done", amountOut: out, tx };
    if (mood === "failed_dirty") {
      undo();
      final = { id, status: "failed", code: "refunded" };
    }
    if (mood === "review") final = { id, status: "review", code: "provider_review_required" };
    const op: Operation = mood === "slow" ? { id, status: "unknown" } : { id, status: "waiting" };
    this.operations.set(key, { op, polls: 0, final });
    if (mood === "lost_after") throw new DeskError("no_answer", true, 1000);
    return op;
  }
  async swap(r: SwapRequest) {
    const out = this.worth(r.amount);
    return this.run(
      r.key,
      JSON.stringify([r.amount.toString(), r.minOut.toString(), r.into]),
      () => {
        if (r.amount > this.zec) return null;
        this.zec -= r.amount;
        this.dollars += out;
        this.swaps += 1;
        return out;
      },
      () => {
        this.zec += r.amount;
        this.dollars -= out;
        this.swaps -= 1;
      },
    );
  }
  async pay(r: PayRequest) {
    const take = (n: bigint) => {
      if (r.asset === "ZEC") this.zec -= n;
      else this.dollars -= n;
    };
    return this.run(
      r.key,
      JSON.stringify([r.asset, r.amount.toString(), r.recipient]),
      () => {
        if (r.amount > (r.asset === "ZEC" ? this.zec : this.dollars)) return null;
        take(r.amount);
        this.paid.push({ asset: r.asset, amount: r.amount, to: r.recipient });
        return r.amount;
      },
      () => {
        take(-r.amount);
        this.paid.pop();
      },
      `0x${"ab".repeat(32)}`,
    );
  }
  async follow(id: string) {
    for (const entry of this.operations.values()) {
      if (entry.op.id !== id) continue;
      entry.polls += 1;
      return entry.polls >= 2 ? entry.final : entry.op;
    }
    throw new DeskError("operation_not_found", false);
  }
  async balance(asset: "ZEC" | Dollar) {
    return asset === "ZEC" ? this.zec : this.dollars;
  }
}

async function drive(
  initial: PlanRecord,
  desk: Desk,
  prices: (second: number) => number,
  seconds: number,
  kill: () => boolean = () => false,
) {
  let disk = JSON.stringify(initial);
  for (let s = 5; s <= seconds; s += 5) {
    const live = JSON.parse(disk) as PlanRecord;
    const now = start + s * 1000;
    const save = () => {
      disk = JSON.stringify(live);
      if (kill()) throw new Error("killed");
    };
    try {
      watch(live, prices(s), now);
      save();
      await advance(live, {
        desk,
        now,
        save,
        confirm: async () => ({ block: 7, amount: BigInt(live.sales[0].received!) }),
      });
      save();
    } catch (error) {
      if ((error as Error).message !== "killed") throw error;
    }
    if (live.life === "done" || live.life === "review") break;
  }
  return JSON.parse(disk) as PlanRecord;
}

describe("a stop that fires", () => {
  it("sells, pays the right address and ends", async () => {
    const first = record("10 ZEC, stop at 850");
    const desk = new FakeDesk(BigInt(first.held));
    const end = await drive(first, desk, (s) => (s < 60 ? 990 : 845), 400);
    expect(end.life).toBe("done");
    expect(desk.swaps).toBe(1);
    expect(desk.paid).toEqual([
      { asset: "USDT", amount: BigInt(end.sales[0].received!), to: ADDRESS },
    ]);
    expect(end.sales[0]).toMatchObject({ stage: "landed", block: 7, level: 850 });
    expect(desk.zec).toBe(0n);
    expect(desk.dollars).toBe(0n);
  });

  it("sells in steps and sends the rest home at the end", async () => {
    const first = record("10 ZEC, sell half if it falls 10%, for 1 days");
    const desk = new FakeDesk(BigInt(first.held), undefined, 890);
    const end = await drive(first, desk, (s) => (s < 60 ? 990 : 890), 400);
    expect(end.life).toBe("done");
    expect(desk.paid.map((p) => [p.asset, p.to])).toEqual([
      ["USDT", ADDRESS],
      ["ZEC", HOME],
    ]);
    expect(desk.paid[1].amount).toBe(500_000_000n);
    expect(end.back?.why).toBe("finished");
  });

  it("returns every ZEC when time runs out", async () => {
    const first = { ...record("10 ZEC, stop at 850"), expiresAt: start + 100_000 };
    const desk = new FakeDesk(BigInt(first.held));
    const end = await drive(first, desk, () => 990, 400);
    expect(end.life).toBe("done");
    expect(end.back?.why).toBe("expired");
    expect(desk.paid).toEqual([{ asset: "ZEC", amount: 1_000_000_000n, to: HOME }]);
  });

  it("lets a sale under way finish when the owner stops", async () => {
    const first = record("10 ZEC, sell half if it falls 10%");
    first.watch = arm(first.plan, 1000, start);
    const desk = new FakeDesk(BigInt(first.held), undefined, 890);
    watch(first, 890, start + 1000);
    watch(first, 890, start + 30_000);
    expect(first.sales).toHaveLength(1);
    sendBack(first, "stopped", start + 31_000);
    const end = await drive(first, desk, () => 890, 400);
    expect(end.life).toBe("done");
    expect(desk.paid.map((p) => p.asset).sort()).toEqual(["USDT", "ZEC"]);
    expect(desk.zec + desk.dollars).toBe(0n);
  });

  it("waits for a thin market, but not forever", async () => {
    const first = record("10 ZEC, stop at 850");
    const desk = new FakeDesk(BigInt(first.held), undefined, 700);
    let codes: (string | null)[] = [];
    const base = desk.quote.bind(desk);
    desk.quote = async (amount) => {
      codes.push("asked");
      return base(amount);
    };
    const end = await drive(first, desk, (s) => (s < 60 ? 990 : 845), 600);
    expect(end.life).toBe("done");
    expect(codes.length).toBeGreaterThan(10);
    codes = [];
    expect(end.sales[0].landedAt! - end.sales[0].firedAt).toBeGreaterThanOrEqual(120_000);
  });
  it("sells at today's price what was still under way when the rest went home", async () => {
    const market = (s: number) => (s < 20 ? 990 : s < 1800 ? 890 : 640);
    const first = record("10 ZEC, sell half if it falls 10%");
    const desk = new FakeDesk(BigInt(first.held), undefined, 640);
    const quote = desk.quote.bind(desk);
    let clock = 0;
    desk.quote = async (amount) => {
      if (clock < 1800) throw new DeskError("no_route", true);
      return quote(amount);
    };
    const end = await drive(first, desk, (s) => market((clock = s)), 3600);
    expect(end.life).toBe("done");
    expect(desk.swaps).toBe(1);
  });
  it("does not wait for a price that nobody can see any more", async () => {
    const first = record("10 ZEC, stop at 850");
    for (const second of [1, 22]) watch(first, 845, start + second * 1000);
    expect(first.sales).toHaveLength(1);
    const desk = new FakeDesk(BigInt(first.held), undefined, 600);
    for (let s = 25; s < 600; s += 5)
      await advance(first, { desk, now: start + s * 1000, save: () => {} });
    expect(desk.swaps).toBe(1);
  });
});

describe("when things go wrong", () => {
  it("does not run twice when the answer is lost", async () => {
    const first = record("10 ZEC, stop at 850");
    let calls = 0;
    const desk = new FakeDesk(BigInt(first.held), () => (calls++ % 2 === 0 ? "lost_after" : "ok"));
    const end = await drive(first, desk, () => 845, 400);
    expect(end.life).toBe("done");
    expect(desk.swaps).toBe(1);
    expect(desk.paid).toHaveLength(1);
  });

  it("asks for a person instead of guessing", async () => {
    const first = record("10 ZEC, stop at 850");
    const desk = new FakeDesk(BigInt(first.held), () => "review");
    const end = await drive(first, desk, () => 845, 400);
    expect(end.life).toBe("review");
    expect(end.sales[0]).toMatchObject({ stage: "review", code: "provider_review_required" });
    expect(desk.swaps).toBe(1);
  });

  it("stops after a refusal that never changes", async () => {
    const first = record("10 ZEC, stop at 850");
    const desk = new FakeDesk(BigInt(first.held), () => "refused");
    const end = await drive(first, desk, () => 845, 4000);
    expect(end.life).toBe("review");
    expect(end.sales[0].code).toBe("route_unavailable");
    expect(desk.zec).toBe(1_000_000_000n);
  });

  it("sends the unsold ZEC home although a payout is stuck", async () => {
    const first = record("10 ZEC, sell half if it falls 10%");
    const moods: Mood[] = ["ok", "review"];
    const desk = new FakeDesk(BigInt(first.held), () => moods.shift() ?? "ok", 890);
    const end = await drive(first, desk, () => 890, 900);
    expect(end.life).toBe("review");
    expect(end.sales[0].stage).toBe("review");
    expect(desk.paid.filter((p) => p.asset === "ZEC")).toEqual([
      { asset: "ZEC", amount: 500_000_000n, to: HOME },
    ]);
  });

  it("keeps the ZEC of a sale that waits to try again out of what goes home", async () => {
    const first = record("12 ZEC, sell half if it falls 10%, a quarter at 14%");
    const desk = new FakeDesk(BigInt(first.held));
    const [swap, pay] = [desk.swap.bind(desk), desk.pay.bind(desk)];
    let clock = 0;
    const closed = () => {
      if (clock < 300) throw new DeskError("route_unavailable", false);
    };
    desk.swap = async (request) => {
      if (desk.swaps === 1) closed();
      return swap(request);
    };
    desk.pay = async (request) => {
      if (request.asset !== "ZEC") closed();
      return pay(request);
    };
    const end = await drive(first, desk, (s) => ((clock = s) < 20 ? 990 : 850), 3000);
    expect(end.sales.map(({ stage }) => stage)).toEqual(["landed", "landed"]);
    expect(desk.swaps).toBe(2);
    expect(desk.paid.find(({ asset }) => asset === "ZEC")?.amount).toBe(300_000_000n);
  });
  it("sends home in the end what no route would take", async () => {
    const first = record("10 ZEC, sell half if it falls 10%, for 1 day");
    const desk = new FakeDesk(BigInt(first.held));
    desk.quote = async () => {
      throw new DeskError("amount_too_low", false);
    };
    const end = await drive(first, desk, (s) => (s < 20 ? 990 : 850), 90_000);
    expect(end).toMatchObject({ life: "review", sales: [{ stage: "review", code: "no_quote" }] });
    expect(desk.paid).toEqual([{ asset: "ZEC", amount: 1_000_000_000n, to: HOME }]);
    // Until then it goes on asking, however long that takes.
    expect(end.back!.why).toBe("finished");
  });
  it("sells the second level before it pays out the first", async () => {
    const first = record("10 ZEC, sell half if it falls 10%, the rest at 14%");
    const desk = new FakeDesk(BigInt(first.held), undefined, 845);
    const order: string[] = [];
    const [swap, pay] = [desk.swap.bind(desk), desk.pay.bind(desk)];
    desk.swap = (r) => (order.push("swap"), swap(r));
    desk.pay = (r) => (order.push("pay"), pay(r));
    const end = await drive(first, desk, () => 845, 900);
    expect(end.life).toBe("done");
    expect(order).toEqual(["swap", "swap", "pay", "pay"]);
  });

  it("keeps payouts waiting while a sale asks for a better quote", async () => {
    const first = record("10 ZEC, sell half if it falls 10%, the rest at 14%");
    const desk = new FakeDesk(BigInt(first.held), undefined, 845);
    const order: string[] = [];
    const [swap, pay, quote] = [desk.swap.bind(desk), desk.pay.bind(desk), desk.quote.bind(desk)];
    let asked = 0;
    desk.quote = async (amount) => ((asked += 1) === 2 ? 1n : quote(amount));
    desk.swap = (r) => (order.push("swap"), swap(r));
    desk.pay = (r) => (order.push("pay"), pay(r));
    expect((await drive(first, desk, () => 845, 900)).life).toBe("done");
    expect(order).toEqual(["swap", "swap", "pay", "pay"]);
  });

  it("keeps every coin through 2,000 random runs of lost answers, failures and restarts", async () => {
    const moods: Mood[] = [
      "ok",
      "ok",
      "ok",
      "lost_before",
      "lost_after",
      "busy",
      "refused",
      "failed_clean",
      "failed_dirty",
      "slow",
    ];
    let done = 0;
    for (let seed = 1; seed <= 2000; seed += 1) {
      const dice = random(seed);
      const text = [
        "10 ZEC, stop at 850",
        "10 ZEC, sell half if it falls 10%, the rest at 14%",
        "7.77777777 ZEC, giảm 5%, 10%, 15%",
        "9.00000001 ZEC, sell a third at -10%, the rest at -14%, half at +10%, the rest at +20%",
      ][seed % 4];
      const first = record(text);
      const held = BigInt(first.held);
      // Half of them have an account of their own, some with more ZEC in it than the plan sells.
      const extra = seed % 2 ? 0n : BigInt(Math.floor(dice() * 3)) * 700_000_000n;
      if (seed % 2 === 0) first.agent = account(extra);
      const desk = new FakeDesk(held + extra, () => moods[Math.floor(dice() * moods.length)], 845);
      const end = await drive(
        first,
        desk,
        // The last plan sells a part on the way up and the rest on the way down.
        (s) => (seed % 4 === 3 && s < 300 ? 1110 : 845),
        6000,
        () => dice() < 0.12,
      );
      const sold = end.sales.reduce((sum, sale) => sum + BigInt(sale.amount), 0n);
      expect(sold, `seed ${seed}`).toBeLessThanOrEqual(held);
      expect(desk.swaps, `seed ${seed}`).toBeLessThanOrEqual(end.sales.length);
      for (const p of desk.paid) expect([ADDRESS, HOME]).toContain(p.to);
      const home = desk.paid
        .filter((p) => p.asset === "ZEC")
        .reduce((sum, p) => sum + p.amount, 0n);
      expect(sold + home, `seed ${seed}`).toBeGreaterThanOrEqual(held + extra);
      if (first.agent && end.back?.stage === "landed") expect(desk.zec, `seed ${seed}`).toBe(0n);
      if (end.life === "done") {
        done += 1;
        expect(desk.zec, `seed ${seed}`).toBe(0n);
        expect(desk.dollars, `seed ${seed}`).toBe(0n);
      } else expect(end.life, `seed ${seed}`).toBe("review");
    }
    expect(done).toBeGreaterThan(1900);
  });
});

describe("practice", () => {
  it("prices with the market and moves nothing outside its own book", async () => {
    const first = record("10 ZEC, stop at 850");
    let now = start;
    const book = { zec: BigInt(first.held), dollars: 0n, operations: {} };
    const desk = new PracticeDesk(
      book,
      () => {},
      async () => 1,
      () => now,
    );
    const quote = await desk.quote(1_000_000_000n, "USDT", 850);
    expect(quote).toBe(8415n * 10n ** 18n);
    let live = first;
    for (let s = 5; s < 200 && live.life !== "done"; s += 5) {
      now = start + s * 1000;
      watch(live, 845, now);
      await advance(live, { desk, now, save: () => {} });
      live = { ...live };
    }
    expect(live.life).toBe("done");
    expect(book.zec).toBe(0n);
    expect(book.dollars).toBe(0n);
    expect(live.sales[0].tx).toBeNull();
  });
});
