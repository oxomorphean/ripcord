import type { Desk } from "./desk";
import { hardestSale, levelNow } from "./engine";
import {
  advanceHold,
  markPaid,
  markUnpaid,
  noteWallet,
  sellAgain,
  sellLess,
  stopHold,
  takeOffer,
  THIN,
  type Swaps,
} from "./hold";
import { ZEC, addressProblem, checkPlan, toAtomic, type Dollar } from "./plan";
import { PracticeDesk } from "./practice";
import type { PlanRecord } from "./record";
import { Refusal } from "./refusal";
import { advance, sendBack } from "./runner";
import { newRecord, sellNow, viewOf, watch, type Confirm } from "./sale";
import type { PlanView } from "./view";

/**
 * Plans that live in the owner's browser: practice, and real plans whose ZEC stays in the wallet.
 * The stop price is written to this browser's storage and nowhere else. The server is asked for the
 * market price and for the cost of a round size, which any visitor asks, and for a swap once there is
 * one to make. Until then it is not told an amount, an address or that there is a plan.
 */

const KEY = "ripcord.local";

interface LocalParts {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Runs one change at a time, also across tabs. */
  lock<T>(work: () => Promise<T>): Promise<T>;
  price(): Promise<number | null>;
  cost(amount: bigint, into: Dollar): Promise<number>;
  /** Asks whether the route is open for about this much, without saying who asks or why. */
  check(zec: number, into: Dollar): Promise<{ cost: number }>;
  swaps: Swaps;
  confirm: Confirm;
  clock(): number;
  id(): string;
}

export class LocalDesk {
  constructor(private readonly parts: LocalParts) {}

  /** Whether this browser holds a plan, without touching it. */
  peek(): PlanView | null {
    const record = this.load();
    return record && viewOf(record);
  }

  /** Clears one plan. Another tab may have armed a new one since. */
  async drop(id?: string): Promise<void> {
    await this.parts.lock(async () => {
      if (this.load()?.id === id) this.parts.storage.removeItem(KEY);
    });
  }

  async practise(input: unknown): Promise<PlanView> {
    return this.start(input, "practice");
  }

  /** Arms a plan that leaves the ZEC in the owner's wallet and asks them when it is time. */
  async hold(input: unknown, returnTo: string): Promise<PlanView> {
    return this.start(input, "wallet", returnTo);
  }

  private async start(input: unknown, kind: "practice" | "wallet", returnTo?: string) {
    const price = await this.price();
    const plan = checkPlan(input, price);
    if (kind === "wallet") {
      const problem = await addressProblem(plan.address, returnTo ?? "");
      if (problem) throw new Refusal(problem);
      // Better to hear now than during a crash that this route is closed.
      const { cost } = await this.parts.check(hardestSale(plan), plan.into);
      // `takeOffer` would turn down every quote of a route that keeps this much.
      if (cost > (1 - THIN) * 100) throw new Refusal("route_refused");
    }
    const record = newRecord(this.parts.id(), plan, price, kind, this.parts.clock());
    record.returnTo = returnTo ?? null;
    return this.parts.lock(async () => {
      const running = this.load();
      // Another tab may have armed one meanwhile. Overwriting it would stop its watch in silence.
      if (running && !running.practice && running.life === "watching")
        throw new Refusal("already_armed", 409);
      this.store(record);
      return viewOf(record);
    });
  }

  /** Looks at the price once and does whatever is due. */
  async read(): Promise<PlanView> {
    // The time of the question, because the lock may be taken for a while.
    const at = this.parts.clock();
    const market = await this.parts.price().catch(() => null);
    return this.change((record) => this.pass(record, market, at));
  }

  async offer(): Promise<PlanView> {
    const price = await this.parts.price().catch(() => null);
    return this.change((record) => takeOffer(record, price, this.context()));
  }

  async walletOpen(open: boolean, byItself = false): Promise<PlanView> {
    return this.change((record) => noteWallet(record, open, byItself));
  }

  async paid(address: string, tx: string | null): Promise<PlanView> {
    const view = await this.change((record) => markPaid(record, address, tx, this.parts.clock()));
    // Only makes 1Click notice sooner, so it may fail.
    if (tx) void this.parts.swaps.submit(address, tx).catch(() => {});
    return view;
  }

  /** Takes back a "sent" that was said by mistake, as long as nothing has been seen. */
  async unpaid(address: string): Promise<PlanView> {
    return this.change((record) => markUnpaid(record, address));
  }

  /** Sells only as much as the wallet can send, through a new address. */
  async less(zec: string): Promise<PlanView> {
    return this.change((record) => sellLess(record, toAtomic(zec, ZEC.decimals)));
  }

  /** Sells what NEAR sent back, through a new address. */
  async again(): Promise<PlanView> {
    return this.change((record) => sellAgain(record, this.parts.clock()));
  }

  /** Sells everything that is left now, without waiting for a level. */
  async sell(): Promise<PlanView> {
    const price = await this.price();
    return this.change((record) => {
      if (!sellNow(record, price, this.parts.clock())) throw new Refusal("nothing_to_sell", 409);
    });
  }

  async stop(): Promise<PlanView> {
    return this.change((record) => {
      if (record.wallet) stopHold(record, this.parts.clock());
      // Practice has no ZEC to send home.
      else if (record.sales.every((sale) => sale.stage === "landed")) record.life = "done";
      else sendBack(record, "stopped", this.parts.clock());
    });
  }

  /**
   * Practice only: carries the price through every level on one side of the plan, so the whole path
   * can be watched. The rules, the sale and the payout run the same code as with real ZEC.
   */
  async drill(): Promise<PlanView> {
    return this.change((record) => {
      if (!record.practice || record.life !== "watching") throw new Refusal("not_practice", 409);
      record.drill ??= nextDrill(record, record.watch.lastPrice, this.parts.clock());
    });
  }

  private context() {
    return { swaps: this.parts.swaps, now: this.parts.clock(), confirm: this.parts.confirm };
  }

  private async price(): Promise<number> {
    const price = await this.parts.price().catch(() => null);
    if (price === null) throw new Refusal("no_price", 503);
    return price;
  }

  private async pass(record: PlanRecord, market: number | null, at: number): Promise<void> {
    const now = this.parts.clock();
    if (record.life !== "watching" && record.life !== "returning") return;
    const price = record.drill ? drilled(record.drill, now) : market;
    if (price !== null) watch(record, price, record.drill ? now : at);
    if (record.wallet) return advanceHold(record, this.context());
    const desk: Desk = new PracticeDesk(record.book!, () => {}, this.parts.cost, this.parts.clock);
    await advance(record, { desk, now, save: () => this.store(record) });
    const { drill } = record;
    if (drill && record.life !== "watching") record.drill = null;
    else if (drill && !drill.after && now >= drill.at + drill.ms) {
      const next = nextDrill(record, drill.to, now);
      const priced = record.sales.every((sale) => sale.stage !== "sell");
      if (priced && next.to !== drill.to) record.drill = next;
    }
  }

  private change(work: (record: PlanRecord) => void | Promise<void>): Promise<PlanView> {
    return this.parts.lock(async () => {
      const record = this.load();
      if (!record) throw new Refusal("not_found", 404);
      await work(record);
      this.store(record);
      return viewOf(record);
    });
  }

  private load(): PlanRecord | null {
    const text = this.parts.storage.getItem(KEY);
    if (!text) return null;
    try {
      const record = JSON.parse(text) as PlanRecord;
      if (record.v !== 1) return null;
      const { book } = record;
      if (book) record.book = { ...book, zec: BigInt(book.zec), dollars: BigInt(book.dollars) };
      return record;
    } catch {
      return null;
    }
  }

  private store(record: PlanRecord) {
    // The practice book counts in bigints, which JSON cannot carry.
    const text = JSON.stringify(record, (_, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    try {
      this.parts.storage.setItem(KEY, text);
    } catch {
      throw new Refusal("no_storage");
    }
  }
}

type Drill = NonNullable<PlanRecord["drill"]>;

/**
 * The next made-up move: just past the nearest level still open, and once none is left, on in the
 * same direction, which is the move the plan was for.
 */
function nextDrill(record: PlanRecord, from: number, now: number): Drill {
  const { plan, watch: state } = record;
  const falling = plan.exits.some((exit) => exit.side === "fall");
  const open = plan.exits
    .filter((exit, i) => !state.fired[i] && exit.side === (falling ? "fall" : "rise"))
    .map((exit) => levelNow(exit, state));
  const move = { at: now, from };
  if (!open.length) return { ...move, to: from * (falling ? 0.8 : 1.08), ms: 24_000, after: true };
  const to = falling ? Math.max(...open) * 0.992 : Math.min(...open) * 1.008;
  return { ...move, to, ms: 8_000, after: false };
}

/** An eased move that ends past the level and stays there. */
function drilled(drill: Drill, now: number): number {
  const part = Math.min(1, Math.max(0, (now - drill.at) / drill.ms));
  return drill.from + (drill.to - drill.from) * part * part * (3 - 2 * part);
}
