import { randomBytes, randomUUID } from "node:crypto";
import { DeskError } from "../desk";
import type { Reading } from "../engine";
import { addressProblem, checkPlan, zecLimit, zecToAtomic, type Plan } from "../plan";
import type { PlanRecord } from "../record";
import { Refusal } from "../refusal";
import { RUN_RULES, advance, sendBack } from "../runner";
import { newRecord, sellNow, viewOf, watch, type Confirm } from "../sale";
import type { PlanView } from "../view";
import {
  createAgentRequest,
  createGrant,
  type AgentApi,
  type Intent,
  type PasskeyOwner,
} from "./agent-api";
import type { Store } from "./store";

/**
 * Plans that sell on their own. The ZEC sits in a NEAR agent account whose rules the owner signed,
 * and this watcher holds a grant that can do nothing outside those rules.
 */

const DAY = 86_400_000;
/** NEAR takes payments at a deposit address for this long. */
const OPEN_MS = 4 * DAY;
/** Long enough to send unsold ZEC home after the plan, and whatever still came to its first address. */
const grantEnd = ({ createdAt, expiresAt }: PlanRecord) =>
  Math.max(expiresAt + 3 * DAY, createdAt + 2 * OPEN_MS);
const MOST_OPEN = 500;
/** How long one round waits for slow plans before the next price is looked at. */
const PATIENCE_MS = 4_000;
/** After a restart nobody watches until the old lease runs out, so it is as short as a slow round. */
const LEASE_MS = 30_000;
/** How often to look for the rest of a deposit that fell short. */
const LOOK_MS = 15_000;
/** How long after a deposit its ZEC has to show in the balance. */
const SHOWN_MS = 120_000;
interface Parts {
  store: Store;
  feed: { read(): Promise<Reading> };
  api: AgentApi;
  confirm: Confirm;
  clock: () => number;
  patienceMs?: number;
}

export class Service {
  private readonly owner = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Plans an earlier round is still working on. */
  private readonly busy = new Set<string>();
  lastTick = 0;

  constructor(private readonly parts: Parts) {}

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

  private async price(): Promise<number> {
    const { price } = await this.parts.feed.read();
    if (price === null) throw new Refusal("no_price", 503);
    return price;
  }

  private check(input: unknown, price: number): Plan {
    if (this.parts.store.count() >= MOST_OPEN) throw new Refusal("full", 503);
    return checkPlan(input, price);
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
    const price = await this.price();
    const plan = this.check(input.plan, price);
    const problem = await addressProblem(plan.address, input.returnTo);
    if (problem) throw new Refusal(problem);

    const record = newRecord(
      randomBytes(12).toString("base64url"),
      plan,
      price,
      "agent",
      this.parts.clock(),
    );
    record.returnTo = input.returnTo;
    const { token: grant, commitment } = createGrant();
    const intent = await api.generate(
      createAgentRequest({
        plan,
        owner: input.owner,
        returnTo: input.returnTo,
        commitment,
        grantExpiresAt: grantEnd(record),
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
      deposits: 1,
      expecting: true,
      depositClosed: false,
      lookAt: 0,
      summary: intent.preview?.summary ?? null,
      acceptedAt: null,
      code: null,
    };
    record.held = "0";
    record.remaining = "0";
    const token = this.parts.store.create(record);
    return { view: viewOf(record), token, intent, summary: record.agent.summary };
  }

  /** Hands the owner's signature on. The owner has to have accepted what NEAR said it does. */
  async sign(id: string, signedData: unknown, accepted: boolean): Promise<PlanView> {
    if (!accepted) throw new Refusal("not_accepted");
    return this.locked(id, async (record, save) => {
      const { api } = this.parts;
      if (!record.agent || record.life !== "signing") throw new Refusal("not_signing", 409);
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
      else sendBack(record, "stopped", this.parts.clock());
    });
  }

  read(id: string): PlanView {
    const found = this.parts.store.read(id);
    if (!found) throw new Refusal("not_found", 404);
    return viewOf(found.record);
  }

  allowed(id: string, token: string): boolean {
    return this.parts.store.allowed(id, token);
  }

  /** Follows a signed plan until its account is live and its deposit address exists. */
  private async onboard(record: PlanRecord, save: () => void): Promise<void> {
    const { api } = this.parts;
    const { agent } = record;
    if (!agent?.submitted) return;
    if (record.life === "signing") {
      const status = await api.status(agent.createId);
      if (status.status === "FAILED") {
        agent.code = status.failure_code ?? "create_failed";
        record.life = "review";
        return;
      }
      if (status.status !== "SUCCESS" || !(await api.policyReady(agent.id))) return;
      await this.askAddress(agent, save);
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
      this.credit(record, held);
      record.life = "watching";
    }
  }

  /** The key is saved first and names the address, so asking twice gives the same one. */
  private async askAddress(agent: NonNullable<PlanRecord["agent"]>, save: () => void) {
    if (agent.depositId) return;
    const deposit = await this.parts.api.deposit(agent.id, agent.depositKey);
    agent.depositId = deposit.correlation_id;
    agent.depositAddress = deposit.details?.deposit_address ?? null;
    agent.minDeposit = deposit.details?.min_amount ?? null;
    save();
  }

  /** What arrived counts for the plan, up to what the signed rules let one sale move. */
  private credit(record: PlanRecord, held: bigint) {
    const { agent, plan } = record;
    const most = zecLimit(plan);
    record.held = (held < most ? held : most).toString();
    record.remaining = record.held;
    if (!agent) return;
    agent.extra = (held - BigInt(record.held)).toString();
    const wanted = zecToAtomic(plan.amount ?? 0);
    const missing = wanted - BigInt(record.held);
    agent.expecting = missing > RUN_RULES.dust && missing * 200n > wanted;
    if (agent.expecting) this.nextAddress(record, agent);
  }

  private nextAddress(record: PlanRecord, agent: NonNullable<PlanRecord["agent"]>) {
    // Without the grant nobody could send home what comes to it.
    agent.expecting = this.parts.clock() + OPEN_MS < grantEnd(record);
    if (!agent.expecting) return;
    agent.deposits += 1;
    agent.depositKey = `rip-deposit-${record.id}-${agent.deposits}`;
    agent.depositId = null;
    agent.depositAddress = null;
  }

  /** Many people send a little first, to see that it arrives. The rest has to count as well. */
  private async topUp(record: PlanRecord, now: number, save: () => void): Promise<void> {
    const { agent } = record;
    if (!agent?.expecting || record.life !== "watching" || record.sales.length) return;
    if (now < agent.lookAt) return;
    agent.lookAt = now + LOOK_MS;
    try {
      const held = await this.parts.api.desk(agent.id, agent.grant).balance("ZEC");
      if (held > BigInt(record.held)) this.credit(record, held);
      // NEAR closes an address that nobody paid for days.
      else if (
        agent.depositId &&
        (await this.parts.api.status(agent.depositId)).status === "FAILED"
      )
        this.nextAddress(record, agent);
      if (agent.expecting) await this.askAddress(agent, save);
    } catch {
      // The plan goes on with what it has.
    }
  }

  get watching(): boolean {
    return this.timer !== null;
  }

  async tick(): Promise<void> {
    const { store, feed, clock } = this.parts;
    if (!store.hold(this.owner, LEASE_MS, clock())) return;
    const queue = store.openIds().filter((id) => !this.busy.has(id));
    if (queue.length) {
      const reading = await feed.read();
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          this.busy.add(id);
          try {
            await this.locked(id, (record, save) => this.pass(record, reading, save));
          } catch (error) {
            const code =
              error instanceof DeskError || error instanceof Refusal ? error.code : "error";
            console.error(`[ripcord] plan pass stopped: ${code}`);
          } finally {
            this.busy.delete(id);
          }
        }
      };
      const all = Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
      // Plans do not share anything, so one that waits for NEAR must not hold up the rest.
      let timer: NodeJS.Timeout | undefined;
      const enough = new Promise((done) => {
        timer = setTimeout(done, this.parts.patienceMs ?? PATIENCE_MS);
      });
      await Promise.race([all, enough]);
      clearTimeout(timer);
      // Whoever had no turn gets one in the next round, with a price that is still fresh.
      queue.length = 0;
    }
    this.lastTick = clock();
  }

  private async pass(record: PlanRecord, { price, at }: Reading, save: () => void) {
    const now = this.parts.clock();
    if (record.life === "signing" && !record.agent?.submitted) {
      // Nothing was signed inside the window, so there is nothing to clean up.
      if (now - record.createdAt > 20 * 60_000) record.life = "done";
      return;
    }
    if (record.life === "signing" || record.life === "funding") {
      if (record.life === "funding" && now > record.expiresAt) sendBack(record, "expired", now);
      else return this.onboard(record, save);
    }
    const { agent, back } = record;
    if ((record.life !== "watching" && record.life !== "returning") || !agent) return;
    if (back && agent.depositId && agent.expecting && !agent.depositClosed && back.nextAt <= now) {
      const { status } = await this.parts.api.status(agent.depositId);
      if (status === "FAILED") agent.depositClosed = true;
      // Credited, or refunded to the same account. The balance gets a moment to show it.
      if (status === "SUCCESS" || status === "REFUNDED") {
        agent.depositedAt ??= now;
        if (now - agent.depositedAt >= SHOWN_MS) agent.depositClosed = true;
      }
    }
    // As old as it is: a plan that had to wait for its turn must not take it for news.
    if (price !== null) watch(record, price, at);
    save();
    await this.topUp(record, now, save);
    const desk = this.parts.api.desk(agent.id, agent.grant);
    await advance(record, { desk, now, save, confirm: this.parts.confirm });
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
        const record = found.record;
        let { version } = found;
        const save = () => {
          version = this.parts.store.write(record, version);
        };
        await change(record, save);
        save();
        return viewOf(record);
      });
    this.locks.set(id, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(id) === run) this.locks.delete(id);
    }
  }
}
