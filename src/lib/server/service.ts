import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { checkEvm, checkZcash } from "../address";
import { arm, levelNow, type Reading } from "../engine";
import { DOLLARS, ZEC, fromAtomic, planSchema, problems, zecToAtomic, type Plan } from "../plan";
import type { MarketView, PlanView } from "../view";
import {
  AgentApi,
  createAgentRequest,
  createGrant,
  type Intent,
  type PasskeyOwner,
} from "./agent-api";
import { findPayout } from "./bsc";
import { DeskError, type Desk } from "./desk";
import { oneClick, type OneClick } from "./oneclick";
import { PracticeDesk, USUAL_COST } from "./practice";
import { PriceFeed } from "./prices";
import type { Offer, PlanRecord } from "./record";
import { advance, sellNow, sendBack, settled, watch, type Confirm } from "./runner";
import { Store } from "./store";
import { advanceWallet } from "./wallet";

export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code);
  }
}

const DAY = 86_400_000;
const MOST_OPEN = 500;
/** An unpaid offer is reused this long, so a second click cannot make a second address. */
const OFFER_FRESH_MS = 4 * 60_000;

interface Parts {
  store: Store;
  feed: { read(): Promise<Reading> };
  api: AgentApi | null;
  oneclick: OneClick;
  confirm: Confirm;
  clock: () => number;
  cost: (amount: bigint, into: keyof typeof DOLLARS) => Promise<number>;
}

export class Service {
  private readonly owner = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private readonly locks = new Map<string, Promise<unknown>>();
  lastTick = 0;
  private readonly drills = new Set<string>();

  constructor(private readonly parts: Parts) {}

  get live(): boolean {
    return this.parts.api !== null;
  }

  start(everyMs = 5_000) {
    if (this.timer) return;
    const beat = () => {
      this.ticking = this.tick()
        .catch(() => console.error("[ripcord] a pass failed; the next one retries"))
        .finally(() => {
          this.timer = setTimeout(beat, everyMs);
        });
    };
    this.timer = setTimeout(beat, 0);
  }

  async market(): Promise<MarketView> {
    const reading = await this.parts.feed.read();
    return {
      at: reading.at,
      price: reading.price,
      sources: reading.used,
      live: this.live,
      sealed: this.parts.oneclick.sealed,
      watching: this.timer !== null,
    };
  }

  private async price(): Promise<number> {
    const { price } = await this.parts.feed.read();
    if (price === null) throw new Refusal("no_price", 503);
    return price;
  }

  private check(input: unknown, price: number): Plan {
    const parsed = planSchema.safeParse(input);
    if (!parsed.success) throw new Refusal("bad_plan");
    const [problem] = problems(parsed.data, price);
    if (problem) throw new Refusal(problem);
    if (this.parts.store.count() >= MOST_OPEN) throw new Refusal("full", 503);
    return parsed.data;
  }

  private blank(plan: Plan, price: number, kind: "practice" | "wallet" | "agent"): PlanRecord {
    const practice = kind === "practice";
    const now = this.parts.clock();
    const held = zecToAtomic(plan.amount ?? 0).toString();
    return {
      v: 1,
      id: randomBytes(12).toString("base64url"),
      practice,
      wallet: kind === "wallet",
      life: kind === "agent" ? "signing" : "watching",
      plan,
      returnTo: null,
      createdAt: now,
      expiresAt: now + plan.days * DAY,
      watch: arm(plan, price, now),
      held,
      remaining: held,
      sales: [],
      back: null,
      agent: null,
      book: practice ? { zec: BigInt(held), dollars: 0n, operations: {} } : null,
    };
  }

  async practise(input: unknown): Promise<{ view: PlanView; token: string }> {
    const price = await this.price();
    const plan = this.check(input, price);
    const record = this.blank(plan, price, "practice");
    const token = this.parts.store.create(pack(record));
    return { view: this.view(record), token };
  }

  /** Both addresses are checked before anything is armed, because neither can be changed later. */
  private async checkPair(plan: Plan, returnTo: string): Promise<{ home: string; to: string }> {
    if (!plan.address) throw new Refusal("no_address");
    const checked = checkEvm(
      plan.address,
      Object.values(DOLLARS).map((d) => d.contract),
    );
    if (checked !== "ok") throw new Refusal(`address_${checked}`);
    const kind = await checkZcash(returnTo);
    if (!kind) throw new Refusal("return_invalid");
    // NEAR can pay transparent Zcash addresses only. ZEC sent back to any other would be stuck.
    if (kind !== "transparent") throw new Refusal("return_shielded");
    return { home: returnTo, to: plan.address };
  }

  /** Arms a plan that leaves the ZEC in the owner's wallet and asks them when it is time. */
  async hold(input: {
    plan: unknown;
    returnTo: string;
  }): Promise<{ view: PlanView; token: string }> {
    const price = await this.price();
    const plan = this.check(input.plan, price);
    const pair = await this.checkPair(plan, input.returnTo);
    try {
      // Better to hear now than during a crash that this route will not take the plan.
      await this.parts.oneclick.estimate(zecToAtomic(plan.amount ?? 0), plan.into, pair);
    } catch (error) {
      if (error instanceof DeskError && !error.retryable) throw new Refusal("route_refused");
      throw new Refusal("no_quote", 503);
    }
    const record = this.blank(plan, price, "wallet");
    record.returnTo = input.returnTo;
    const token = this.parts.store.create(record);
    return { view: this.view(record), token };
  }

  /** A fresh one-time address for a sale that waits for its owner. */
  async offer(id: string): Promise<PlanView> {
    return this.locked(id, async (record) => {
      const sale = record.sales.find((x) => x.stage === "ask");
      if (!record.wallet || !sale) throw new Refusal("nothing_to_pay", 409);
      const now = this.parts.clock();
      const last = sale.offers.at(-1);
      if (last && now - last.at < OFFER_FRESH_MS) return;
      const { into, address } = record.plan;
      const firm = await this.parts.oneclick.firm(
        BigInt(sale.amount),
        into,
        record.returnTo ?? "",
        address ?? "",
      );
      if ((await checkZcash(firm.address)) !== "transparent") throw new Refusal("bad_offer", 502);
      // A quote far under the market is worse than a short wait.
      const { price } = await this.parts.feed.read();
      const dollars = Number(fromAtomic(firm.amountOut.toString(), DOLLARS[into].decimals));
      const worth = Number(fromAtomic(sale.amount, ZEC.decimals)) * (price ?? sale.price);
      if (dollars < worth * 0.92) throw new Refusal("thin_market", 503);
      sale.offers.push({
        address: firm.address,
        at: now,
        out: firm.amountOut.toString(),
        minOut: firm.minOut.toString(),
        deadline: firm.deadline,
        seconds: firm.seconds,
      });
      sale.code = null;
    });
  }

  /** The owner says the current offer was paid, with the transaction id if the wallet gave one. */
  async paid(id: string, tx: string | null): Promise<PlanView> {
    return this.locked(id, async (record) => {
      const sale = record.sales.find((x) => x.stage === "ask" && x.offers.length);
      const last = sale?.offers.at(-1);
      if (!sale || !last) throw new Refusal("nothing_to_pay", 409);
      sale.paid = { address: last.address, at: this.parts.clock(), tx };
      sale.stage = "paying";
      sale.code = null;
      sale.nextAt = 0;
      if (tx) await this.parts.oneclick.submit(last.address, tx).catch(() => {});
    });
  }

  /** Sells everything that is left now, without waiting for a level. */
  async sell(id: string): Promise<PlanView> {
    const price = await this.price();
    return this.locked(id, async (record) => {
      if (!sellNow(record, price, this.parts.clock())) throw new Refusal("nothing_to_sell", 409);
    });
  }

  /** Prepares the one signature that creates the account, its rules and the watcher's grant. */
  async prepare(input: {
    plan: unknown;
    returnTo: string;
    owner: PasskeyOwner;
  }): Promise<{ view: PlanView; token: string; intent: Intent; summary: string | null }> {
    const { api } = this.parts;
    if (!api) throw new Refusal("no_partner_key", 503);
    const price = await this.price();
    const plan = this.check(input.plan, price);
    await this.checkPair(plan, input.returnTo);

    const record = this.blank(plan, price, "agent");
    record.returnTo = input.returnTo;
    const { token: grant, commitment } = createGrant();
    const intent = await api.generate(
      createAgentRequest({
        plan,
        owner: input.owner,
        returnTo: input.returnTo,
        commitment,
        // Long enough after the plan ends to send unsold ZEC home, and longer than the four days in
        // which a payment can still arrive at the deposit address.
        grantExpiresAt: Math.max(record.expiresAt + 3 * DAY, record.createdAt + 8 * DAY),
      }),
      `rip-create-${record.id}`,
    );
    if (!intent.agent_id || intent.intent.standard !== "webauthn")
      throw new Refusal("bad_intent", 502);
    record.agent = {
      id: intent.agent_id,
      grant,
      createId: intent.correlation_id,
      submitted: false,
      depositKey: `rip-deposit-${record.id}`,
      depositId: null,
      depositAddress: null,
      minDeposit: null,
      depositClosed: false,
      summary: intent.preview?.summary ?? null,
      acceptedAt: null,
      code: null,
    };
    record.held = "0";
    record.remaining = "0";
    const token = this.parts.store.create(record);
    return { view: this.view(record), token, intent, summary: record.agent.summary };
  }

  /** Hands the owner's signature on. The owner has to have accepted what NEAR said it does. */
  async sign(id: string, signedData: unknown, accepted: boolean): Promise<PlanView> {
    if (!accepted) throw new Refusal("not_accepted");
    return this.locked(id, async (record, save) => {
      const { api } = this.parts;
      if (!api || !record.agent || record.life !== "signing") throw new Refusal("not_signing", 409);
      if (!record.agent.submitted) {
        record.agent.acceptedAt ??= this.parts.clock();
        await api.submit("agent_create", record.agent.createId, signedData);
        record.agent.submitted = true;
        save();
      }
      await this.onboard(record, save);
    });
  }

  async stop(id: string): Promise<PlanView> {
    return this.locked(id, async (record) => {
      if (record.life === "signing") record.life = "done";
      else if (record.wallet) {
        // Nothing was ever taken. A payment already under way still pays out to its owner.
        record.sales = record.sales.filter((sale) => sale.stage !== "ask");
        if (record.sales.every(settled)) record.life = "done";
        else record.expiresAt = Math.min(record.expiresAt, this.parts.clock());
      } else sendBack(record, "stopped", this.parts.clock());
    });
  }

  /**
   * Practice only: carries the price through every level on one side of the plan, so the whole path
   * can be watched. The watcher, the sale and the payout run the same code as with real ZEC.
   */
  async drill(id: string): Promise<PlanView> {
    const view = await this.locked(id, async (record) => {
      if (!record.practice || record.life !== "watching") throw new Refusal("not_practice", 409);
      if (record.drill) return;
      record.drill = nextDrill(record, record.watch.lastPrice, this.parts.clock());
    });
    if (!this.drills.has(id)) {
      this.drills.add(id);
      const follow = async () => {
        const after = await this.locked(id, (record, save) => this.pass(record, null, save)).catch(
          () => null,
        );
        if (after?.drill) setTimeout(follow, 1_200);
        else this.drills.delete(id);
      };
      setTimeout(follow, 1_200);
    }
    return view;
  }

  read(id: string): PlanView {
    const found = this.parts.store.read(id);
    if (!found) throw new Refusal("not_found", 404);
    return this.view(unpack(found.record));
  }

  allowed(id: string, token: string): boolean {
    return this.parts.store.allowed(id, token);
  }

  /** Follows a signed plan until its account is live and its deposit address exists. */
  private async onboard(record: PlanRecord, save: () => void): Promise<void> {
    const { api } = this.parts;
    const { agent } = record;
    if (!api || !agent?.submitted) return;
    if (record.life === "signing") {
      const status = await api.status(agent.createId);
      if (status.status === "FAILED") {
        agent.code = status.failure_code ?? "create_failed";
        record.life = "review";
        return;
      }
      if (status.status !== "SUCCESS" || !(await api.policyReady(agent.id))) return;
      if (!agent.depositId) {
        const deposit = await api.deposit(agent.id, agent.depositKey);
        agent.depositId = deposit.correlation_id;
        agent.depositAddress = deposit.details?.deposit_address ?? null;
        agent.minDeposit = deposit.details?.min_amount ?? null;
        save();
      }
      if (agent.depositAddress) record.life = "funding";
      return;
    }
    if (record.life === "funding" && agent.depositId) {
      const status = await api.status(agent.depositId);
      if (status.failure_code === "deposit_expired") {
        agent.depositClosed = true;
        agent.code = "deposit_expired";
        record.life = "done";
        return;
      }
      if (status.status === "FAILED") {
        agent.code = status.failure_code ?? "deposit_failed";
        record.life = "review";
        return;
      }
      if (status.status !== "SUCCESS" && status.status !== "REFUNDED") return;
      const held = await api.desk(agent.id, agent.grant).balance("ZEC");
      if (held <= 0n) return;
      record.held = held.toString();
      record.remaining = record.held;
      record.life = "watching";
    }
  }

  private desk(record: PlanRecord): Desk | null {
    if (record.book) {
      const book = record.book;
      return new PracticeDesk(book, () => {}, this.parts.cost, this.parts.clock);
    }
    if (!this.parts.api || !record.agent) return null;
    return this.parts.api.desk(record.agent.id, record.agent.grant);
  }

  async tick(): Promise<void> {
    const { store, feed, clock } = this.parts;
    if (!store.hold(this.owner, 60_000, clock())) return;
    const ids = store.openIds();
    if (ids.length) {
      const { price } = await feed.read();
      // Plans do not share anything, so a slow one must not hold up the rest.
      const queue = [...ids];
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          try {
            await this.locked(id, (record, save) => this.pass(record, price, save));
          } catch (error) {
            const code =
              error instanceof DeskError || error instanceof Refusal ? error.code : "error";
            console.error(`[ripcord] plan pass stopped: ${code}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));
    }
    this.lastTick = clock();
  }

  private async pass(record: PlanRecord, market: number | null, save: () => void): Promise<void> {
    const now = this.parts.clock();
    const price = record.drill ? drilled(record.drill, now) : market;
    if (record.life === "signing" && !record.agent?.submitted) {
      // Nothing was signed inside the window, so there is nothing to clean up.
      if (now - record.createdAt > 20 * 60_000) record.life = "done";
      return;
    }
    if (record.life === "signing" || record.life === "funding") {
      if (record.life === "funding" && now > record.expiresAt) sendBack(record, "expired", now);
      else return this.onboard(record, save);
    }
    if (record.life !== "watching" && record.life !== "returning") return;
    const confirm = record.practice ? undefined : this.parts.confirm;
    if (record.wallet) {
      if (price !== null) watch(record, price, now);
      return advanceWallet(record, { oneclick: this.parts.oneclick, now, confirm });
    }
    const desk = this.desk(record);
    if (!desk) return;
    const { agent, back } = record;
    if (
      back &&
      agent?.depositId &&
      record.held === "0" &&
      !agent.depositClosed &&
      back.nextAt <= now
    ) {
      const deposit = await this.parts.api?.status(agent.depositId);
      if (deposit?.status === "FAILED") agent.depositClosed = true;
    }
    if (price !== null) watch(record, price, now);
    save();
    await advance(record, {
      desk,
      now,
      save,
      confirm,
    });
    const { drill } = record;
    if (drill && record.life !== "watching") record.drill = null;
    else if (drill && !drill.after && now >= drill.at + drill.ms) {
      const next = nextDrill(record, drill.to, now);
      const priced = record.sales.every((sale) => sale.stage !== "sell");
      if (priced && next.to !== drill.to) record.drill = next;
    }
  }

  /** One change at a time per plan, inside this process. The version check covers the rest. */
  private async locked(
    id: string,
    change: (record: PlanRecord, save: () => void) => Promise<void>,
  ): Promise<PlanView> {
    const before = this.locks.get(id) ?? Promise.resolve();
    const run = before
      .catch(() => {})
      .then(async () => {
        const found = this.parts.store.read(id);
        if (!found) throw new Refusal("not_found", 404);
        const record = unpack(found.record);
        let { version } = found;
        const save = () => {
          version = this.parts.store.write(pack(record), version);
        };
        await change(record, save);
        save();
        return this.view(record);
      });
    this.locks.set(id, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(id) === run) this.locks.delete(id);
    }
  }

  private view(record: PlanRecord): PlanView {
    const zec = (atomic: string) => fromAtomic(atomic, ZEC.decimals);
    const { watch: state, plan } = record;
    return {
      id: record.id,
      practice: record.practice,
      wallet: record.wallet,
      life: record.life,
      plan,
      returnTo: record.returnTo,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      reference: state.reference,
      peak: state.peak,
      levels: plan.exits.map((exit) => levelNow(exit, state)),
      price: state.lastPrice,
      priceAt: state.lastAt,
      zec: zec(record.held),
      left: zec(record.remaining),
      sales: record.sales.map((sale) => ({
        exit: sale.exit,
        firedAt: sale.firedAt,
        price: sale.price,
        level: sale.level,
        zec: zec(sale.amount),
        manual: sale.manual,
        stage: sale.stage,
        dollars: sale.received ? fromAtomic(sale.received, DOLLARS[plan.into].decimals) : null,
        tx: sale.tx,
        block: sale.block,
        landedAt: sale.landedAt,
        code: sale.code,
        offer:
          sale.stage === "ask" && sale.offers.length
            ? offerView(sale.offers.at(-1)!, plan.into)
            : null,
      })),
      back: record.back
        ? {
            why: record.back.why,
            stage: record.back.stage,
            zec: record.back.amount ? zec(record.back.amount) : null,
            tx: record.back.tx,
          }
        : null,
      deposit: record.agent?.depositAddress
        ? {
            address: record.agent.depositAddress,
            least: record.agent.minDeposit ? zec(record.agent.minDeposit) : null,
          }
        : null,
      code:
        record.agent?.code ??
        record.sales.find((sale) => sale.stage === "review")?.code ??
        record.back?.code ??
        null,
      drill: Boolean(record.drill),
      crossedAt: state.crossedSince.reduce<number | null>(
        (first, at, i) =>
          at === null || state.fired[i] ? first : first === null ? at : Math.min(first, at),
        null,
      ),
    };
  }
}

/**
 * The next made-up move: just past the nearest level still open, and once none is left, on in the
 * same direction, which is the move the plan was for.
 */
function nextDrill(
  record: PlanRecord,
  from: number,
  now: number,
): NonNullable<PlanRecord["drill"]> {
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
function drilled(drill: NonNullable<PlanRecord["drill"]>, now: number): number {
  const part = Math.min(1, Math.max(0, (now - drill.at) / drill.ms));
  return drill.from + (drill.to - drill.from) * part * part * (3 - 2 * part);
}

function offerView(offer: Offer, into: keyof typeof DOLLARS) {
  const { decimals } = DOLLARS[into];
  return {
    address: offer.address,
    dollars: fromAtomic(offer.out, decimals),
    least: fromAtomic(offer.minOut, decimals),
    until: offer.at + OFFER_FRESH_MS,
    seconds: offer.seconds,
  };
}

/** The practice book holds bigints, which JSON cannot carry. */
function pack(record: PlanRecord): PlanRecord {
  if (!record.book) return record;
  const { zec, dollars, operations } = record.book;
  return {
    ...record,
    book: { zec: zec.toString(), dollars: dollars.toString(), operations } as never,
  };
}
function unpack(record: PlanRecord): PlanRecord {
  if (record.book)
    record.book = {
      ...record.book,
      zec: BigInt(record.book.zec),
      dollars: BigInt(record.book.dollars),
    };
  return record;
}

/** The live route cost, asked for at most once a minute. */
function costReader(oneclick: OneClick): Parts["cost"] {
  let last: { at: number; cost: number } | null = null;
  return async (amount, into) => {
    if (last && Date.now() - last.at < 60_000) return last.cost;
    try {
      const { cost } = await oneclick.estimate(amount, into);
      last = { at: Date.now(), cost };
      return cost;
    } catch {
      return last?.cost ?? USUAL_COST;
    }
  };
}

const HOLDER = Symbol.for("ripcord.service");
type Holder = { [HOLDER]?: Service };

/** One service per process, kept across hot reloads. */
export function service(): Service {
  const holder = globalThis as Holder;
  if (!holder[HOLDER]) {
    const key = process.env.NEAR_INTENTS_AGENT_API_KEY?.trim();
    const base = process.env.NEAR_INTENTS_AGENT_API_URL?.trim();
    holder[HOLDER] = new Service({
      store: new Store(process.env.RIPCORD_DATA ?? join(process.cwd(), "data")),
      feed: new PriceFeed(),
      api: key ? new AgentApi(key, base || undefined) : null,
      clock: Date.now,
      oneclick: oneClick(),
      confirm: (tx, own) => findPayout(tx, own.plan.into, own.plan.address ?? ""),
      cost: costReader(oneClick()),
    });
  }
  return holder[HOLDER];
}
