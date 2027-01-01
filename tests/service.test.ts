import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNearMock, type NearMock } from "../scripts/near-mock";
import { readSentence } from "@/lib/sentence";
import { DeskError } from "@/lib/desk";
import { AgentApi, createAgentRequest, policyFor } from "@/lib/server/agent-api";
import { Service } from "@/lib/server/service";
import { Store } from "@/lib/server/store";
import { softPasskey } from "./passkey";

const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

let directory: string;
let mock: NearMock;
let price: number | null;
let now: number;
/** How long a plan waits for its turn after the price was read. */
let queued = 0;
const stores: Store[] = [];

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "ripcord-"));
  price = 1000;
  now = Date.now();
  queued = 0;
  mock = await startNearMock({ price: () => price ?? 0 });
});
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await mock.close();
  rmSync(directory, { recursive: true, force: true });
});

function build(api = new AgentApi("mock-key", mock.url), patienceMs?: number) {
  const store = new Store(directory);
  stores.push(store);
  return new Service({
    store,
    patienceMs,
    feed: {
      read: async () => {
        const at = now;
        now += queued;
        return { at, price, used: ["a", "b"], dropped: [] };
      },
    },
    api,
    confirm: async (tx, { sales }) => ({
      block: 77,
      amount: BigInt(sales.find((sale) => sale.tx === tx)!.received!),
    }),
    clock: () => now,
  });
}
const plan = (text: string) => readSentence(`${text} to ${ADDRESS}`, 1000).plan;
async function pass(service: Service, times: number, seconds = 5) {
  for (let i = 0; i < times; i += 1) {
    now += seconds * 1000;
    await service.tick();
  }
}

async function armed(service: Service, text = "10 ZEC, stop at 850") {
  const passkey = softPasskey();
  const { view, token, intent } = await service.prepare({
    plan: plan(text),
    returnTo: HOME,
    owner: passkey.owner,
  });
  await service.sign(view.id, passkey.sign(intent.intent), true);
  return { id: view.id, token };
}

describe("ZEC that arrives late", () => {
  it("is sent home when the plan was stopped before it came", async () => {
    const service = build();
    const { id } = await armed(service);
    expect((await service.stop(id)).life).toBe("returning");
    await pass(service, 3, 40);
    expect(service.read(id)).toMatchObject({ life: "returning", code: "late_deposit" });

    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 4, 40);
    expect(service.read(id).life).toBe("done");
    expect(mock.payouts).toHaveLength(1);
    expect(mock.payouts[0]).toMatchObject({ recipient: HOME, amount: "1000000000" });
  });

  it("stops waiting once the address is closed", async () => {
    const service = build();
    const [stopped, left] = [await armed(service), await armed(service)];
    await service.stop(stopped.id);
    mock.expireDeposits();
    await pass(service, 3, 40);
    expect(service.read(stopped.id).life).toBe("done");
    expect(service.read(left.id)).toMatchObject({ life: "done", code: "deposit_expired" });
  });
});

describe("a deposit that is not the plan's amount", () => {
  const paid = (recipient: string) =>
    mock.payouts
      .filter((payout) => payout.recipient === recipient && payout.chain === "zec")
      .reduce((sum, payout) => sum + BigInt(payout.amount), 0n);

  it("sells the plan's amount and sends the rest home when too much came", async () => {
    const service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "2500000000");
    await pass(service, 3);
    price = 840;
    await pass(service, 60);
    const end = service.read(id);
    expect(end.life).toBe("done");
    expect(end.sales).toHaveLength(1);
    expect(end.sales[0]).toMatchObject({ stage: "landed", zec: "10.1" });
    expect(paid(HOME)).toBe(1_490_000_000n);
  });

  it("sends all of it home when stopped", async () => {
    const service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "2500000000");
    await pass(service, 3);
    await service.stop(id);
    await pass(service, 40);
    expect(service.read(id).life).toBe("done");
    expect(paid(HOME)).toBe(2_500_000_000n);
  });

  it("protects the rest too when a small test payment came first", async () => {
    const service = build();
    const { id } = await armed(service);
    const [agent] = mock.agents.keys();
    mock.fund(agent, "1000000");
    await pass(service, 3);
    expect(service.read(id)).toMatchObject({ life: "watching", zec: "0.01" });
    // An address takes one payment, so the rest needs one of its own.
    await pass(service, 2);
    expect(service.read(id).deposit).not.toBeNull();
    const keys = mock.calls.filter(({ path }) => path.endsWith("/deposit")).map(({ key }) => key);
    expect(new Set(keys).size).toBe(2);
    mock.fund(agent, "999000000");
    await pass(service, 10);
    expect(service.read(id)).toMatchObject({ zec: "10", deposit: null });
    price = 840;
    await pass(service, 20);
    expect(service.read(id)).toMatchObject({ life: "done", sales: [{ zec: "10" }] });
  });
});

it("sends home what comes after a stop, although a test payment came first", async () => {
  const service = build();
  const { id } = await armed(service);
  const [agent] = mock.agents.keys();
  mock.fund(agent, "1000000");
  await pass(service, 6);
  await service.stop(id);
  await pass(service, 6, 40);
  expect(mock.payouts.map(({ amount }) => amount)).toEqual(["1000000"]);
  expect(service.read(id)).toMatchObject({ life: "returning", code: "late_deposit" });
  mock.fund(agent, "999000000");
  await pass(service, 8, 40);
  expect(mock.payouts.map(({ amount }) => amount)).toEqual(["1000000", "999000000"]);
  expect(service.read(id)).toMatchObject({ life: "done", back: { zec: "10" } });
});

it("lets go of a plan whose sale got stuck while more ZEC may still come", async () => {
  const api = new AgentApi("mock-key", mock.url);
  const desk = api.desk.bind(api);
  api.desk = (agent, grant) => {
    const real = desk(agent, grant);
    real.swap = async () => {
      throw new DeskError("policy_asset_denied", false);
    };
    return real;
  };
  const service = build(api);
  const { id } = await armed(service);
  mock.fund([...mock.agents.keys()][0], "1000000");
  await pass(service, 6);
  price = 840;
  await pass(service, 30, 20);
  expect(service.read(id)).toMatchObject({
    life: "returning",
    code: "late_deposit",
    sales: [{ stage: "review" }],
  });
});

it("gives the ZEC back when no sale can be made of it", async () => {
  const api = new AgentApi("mock-key", mock.url);
  const desk = api.desk.bind(api);
  api.desk = (agent, grant) => {
    const real = desk(agent, grant);
    real.swap = async () => {
      throw new DeskError("route_unavailable", false);
    };
    return real;
  };
  const service = build(api);
  const { id } = await armed(service);
  mock.fund([...mock.agents.keys()][0], "1000000000");
  await pass(service, 3);
  price = 840;
  await pass(service, 80, 60);
  expect(service.read(id)).toMatchObject({
    life: "review",
    code: "route_unavailable",
    back: { stage: "landed", zec: "10" },
  });
  expect(mock.payouts).toMatchObject([{ chain: "zec", recipient: HOME, amount: "1000000000" }]);
});

it("refuses a signature without the owner's acceptance", async () => {
  const service = build();
  const passkey = softPasskey();
  const { view, intent, summary } = await service.prepare({
    plan: plan("10 ZEC, stop at 850"),
    returnTo: HOME,
    owner: passkey.owner,
  });
  expect(summary).toContain("Create an agent");
  await expect(service.sign(view.id, passkey.sign(intent.intent), false)).rejects.toThrow(
    "not_accepted",
  );
  expect(mock.agents.size === 0 || service.read(view.id).life === "signing").toBe(true);
});

it("counts the seconds past a level by the age of the price", async () => {
  const service = build();
  const { id } = await armed(service);
  mock.fund([...mock.agents.keys()][0], "1000000000");
  await pass(service, 4);
  price = 840;
  await pass(service, 4);
  queued = 5_000;
  await pass(service, 1, 4);
  expect(service.read(id).sales).toHaveLength(0);
  queued = 0;
  await pass(service, 1);
  expect(service.read(id).sales).toHaveLength(1);
});

it("sells an agent plan at once when asked", async () => {
  const service = build();
  const { id } = await armed(service);
  mock.fund([...mock.agents.keys()][0], "1000000000");
  await pass(service, 3);
  await service.sell(id);
  await pass(service, 8);
  expect(service.read(id)).toMatchObject({ life: "done" });
  expect(mock.payouts[0]).toMatchObject({ chain: "bsc", recipient: ADDRESS.toLowerCase() });
});

it("sells the other plans while one waits for an answer that never comes", async () => {
  const api = new AgentApi("mock-key", mock.url);
  const desk = api.desk.bind(api);
  let stuck = "";
  let asked = 0;
  api.desk = (id, grant) => {
    const real = desk(id, grant);
    if (id === stuck) {
      real.quote = () => {
        asked += 1;
        return new Promise(() => {});
      };
    }
    return real;
  };
  const service = build(api, 60);
  const [slow, fine] = [await armed(service), await armed(service)];
  const agents = [...mock.agents.keys()];
  for (const agent of agents) mock.fund(agent, "1000000000");
  // A round in which every plan is still busy ends at once, so counting rounds would not wait at all.
  const until = async (ready: () => boolean) => {
    const giveUp = Date.now() + 4_000;
    while (!ready() && Date.now() < giveUp) {
      await pass(service, 1);
      await new Promise((done) => setTimeout(done, 5));
    }
  };
  await until(() => [slow, fine].every(({ id }) => service.read(id).life === "watching"));
  stuck = agents[0];
  price = 840;
  await until(() => asked > 0 && service.read(fine.id).life === "done");
  await pass(service, 3);
  expect(service.read(fine.id)).toMatchObject({ life: "done" });
  expect(mock.payouts).toHaveLength(1);
  // The stuck one keeps its place and is not asked for a second time.
  expect(service.read(slow.id)).toMatchObject({ life: "watching" });
  expect(asked).toBe(1);
});

describe("arming with real money", () => {
  it("goes from one signature to dollars at the right address", async () => {
    const service = build();
    const { id } = await armed(service);
    let view = service.read(id);
    expect(view.life).toBe("funding");
    expect(view.deposit).toEqual({ address: HOME, least: "0.001" });
    await pass(service, 3);
    expect(service.read(id).life).toBe("funding");

    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 2);
    view = service.read(id);
    expect(view).toMatchObject({ life: "watching", zec: "10", levels: [850] });

    price = 840;
    await pass(service, 16);
    view = service.read(id);
    expect(view.life).toBe("done");
    expect(view.sales).toHaveLength(1);
    expect(view.sales[0]).toMatchObject({ stage: "landed", zec: "10", dollars: "8332.8" });
    expect(mock.payouts).toEqual([
      {
        chain: "bsc",
        recipient: ADDRESS.toLowerCase(),
        amount: "8332800000000000000000",
        asset: expect.stringContaining("0x55d398"),
      },
    ]);
  });

  it("signs once and sends each money request once, even when answers are lost", async () => {
    const service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 2);
    mock.trouble.push(
      { path: "/swap", mode: "rate_limited" },
      { path: "/withdraw", mode: "drop_after" },
    );
    price = 840;
    await pass(service, 30);
    expect(service.read(id).life).toBe("done");
    expect(mock.payouts).toHaveLength(1);
    const keys = mock.calls.filter((c) => c.path.endsWith("/withdraw")).map((c) => c.key);
    expect(new Set(keys).size).toBe(1);
  });

  it("carries on after a restart in the middle of a sale", async () => {
    let service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 2);
    price = 840;
    await pass(service, 6);
    expect(service.read(id).sales).toHaveLength(1);
    now += 61_000;
    service = build();
    await pass(service, 12);
    expect(service.read(id).life).toBe("done");
    expect(mock.payouts).toHaveLength(1);
  });

  it("sends the ZEC home when the owner stops", async () => {
    const service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 2);
    await service.stop(id);
    await pass(service, 6);
    expect(service.read(id)).toMatchObject({
      life: "done",
      left: "0",
      back: { why: "stopped", stage: "landed", zec: "10" },
    });
    expect(mock.payouts).toMatchObject([{ chain: "zec", recipient: HOME }]);
  });

  it("refuses a forged signature", async () => {
    const service = build();
    const real = softPasskey();
    const thief = softPasskey();
    const { view, intent } = await service.prepare({
      plan: plan("10 ZEC, stop at 850"),
      returnTo: HOME,
      owner: real.owner,
    });
    const forged = thief.sign(intent.intent);
    forged.credential.id = real.owner.credential_id;
    await expect(service.sign(view.id, forged, true)).rejects.toMatchObject({
      code: "wallet_request_signature_invalid",
    });
    expect(service.read(view.id).life).toBe("signing");
  });

  it("refuses what cannot work before asking for a signature", async () => {
    const service = build();
    const { owner } = softPasskey();
    const base = { returnTo: HOME, owner };
    const refuse = (text: string, code: string, extra = {}) =>
      expect(service.prepare({ ...base, plan: plan(text), ...extra })).rejects.toMatchObject({
        code,
      });
    await refuse("10 ZEC, stop at 1200", "already_crossed");
    await refuse("10 ZEC", "no_exit");
    await refuse("10 ZEC, stop at 850", "return_invalid", { returnTo: `${HOME.slice(0, -1)}2` });
    const contract = {
      ...plan("10 ZEC, stop at 850"),
      address: "0x55d398326f99059ff775485246999027b3197955",
    };
    await expect(service.prepare({ ...base, plan: contract })).rejects.toMatchObject({
      code: "address_contract",
    });
    const typo = { ...plan("10 ZEC, stop at 850"), address: ADDRESS.replace("8894E0", "8894e0") };
    await expect(service.prepare({ ...base, plan: typo })).rejects.toMatchObject({
      code: "address_checksum",
    });
    expect(mock.calls).toHaveLength(0);
  });
});

describe("the stand-in", () => {
  it("really applies NEAR's published schema", async () => {
    const send = (body: unknown) =>
      fetch(`${mock.url}/v1/generate-intent`, {
        method: "POST",
        headers: { "X-API-Key": "mock-key", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then((response) => response.status);
    const { owner } = softPasskey();
    const good = createAgentRequest({
      plan: plan("10 ZEC, stop at 850"),
      owner,
      returnTo: HOME,
      commitment: "a".repeat(64),
      grantExpiresAt: now + 86_400_000,
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await send(good)).toBe(200);
    expect(await send({ ...good, policy: { ...good.policy, surprise: true } })).toBe(400);
    expect(await send({ ...good, policy: { ...good.policy, actions: ["sell"] } })).toBe(400);
    expect(await send({ ...good, grant: { ...good.grant, credential: "short" } })).toBe(400);
    expect(quiet).toHaveBeenCalledTimes(3);
    expect(() =>
      createAgentRequest({
        plan: plan("1 ZEC, stop at 850"),
        owner,
        returnTo: `u1${"q".repeat(127)}`,
        commitment: "",
        grantExpiresAt: 0,
      }),
    ).toThrow("return_address_too_long");
  });
});

describe("the signed rules", () => {
  it("allow this plan and nothing else", () => {
    const policy = policyFor(plan("10 ZEC, stop at 850"), HOME);
    expect(policy.actions).toEqual(["swap", "withdraw"]);
    expect(policy.destinations).toEqual({
      mode: "only",
      list: [
        { action: "withdraw", chain: "bsc", address: ADDRESS.toLowerCase(), memo: null },
        { action: "withdraw", chain: "zec", address: HOME, memo: null },
      ],
    });
    expect(policy.assets).toHaveLength(2);
    expect(policy.limits.per_transaction["nep141:zec.omft.near"]).toBe("1010000000");
  });
});

describe("what is on disk", () => {
  it("shows no price, address or grant", async () => {
    const service = build();
    const { id, token } = await armed(service);
    for (const store of stores) store.close();
    stores.length = 0;
    const bytes = readdirSync(directory)
      .filter((name) => name !== "secret.key")
      .map((name) => readFileSync(join(directory, name)).toString("latin1"))
      .join("");
    expect(bytes).toContain(id);
    for (const secret of [ADDRESS.toLowerCase(), ADDRESS, HOME, "850", "ngt_", token, "stop"])
      expect(bytes).not.toContain(secret);
    expect(statSync(join(directory, "secret.key")).mode & 0o777).toBe(0o600);
    expect(statSync(join(directory, "ripcord.db")).mode & 0o777).toBe(0o600);
  });
  it("opens only with the right token, and one watcher at a time", async () => {
    const service = build();
    const { id, token } = await armed(service);
    expect(service.allowed(id, token)).toBe(true);
    expect(service.allowed(id, `${token}x`)).toBe(false);
    expect(service.allowed("nobody", token)).toBe(false);
    const [store] = stores;
    expect(store.hold("one", 1000, now + 200_000)).toBe(true);
    expect(store.hold("two", 1000, now + 200_500)).toBe(false);
    expect(store.hold("two", 1000, now + 202_000)).toBe(true);
  });
});

describe("a route that is closed for hours", () => {
  /** A NEAR whose given desk call is refused until the clock reaches `until`. */
  function troubled(part: "swap" | "pay", until: () => number, asset?: string) {
    const api = new AgentApi("mock-key", mock.url);
    const desk = api.desk.bind(api);
    api.desk = (agent, grant) => {
      const real = desk(agent, grant);
      const go = real[part].bind(real) as (r: unknown) => Promise<never>;
      real[part] = (async (request: { asset?: string }) => {
        if (now < until() && (!asset || request.asset === asset))
          throw new DeskError("route_unavailable", false);
        return go(request);
      }) as never;
      return real;
    };
    return api;
  }
  const HOUR = 3_600_000;
  const fund = (amount: string) => mock.fund([...mock.agents.keys()][0], amount);

  it("dollars are paid out once the route is back after an hour", async () => {
    const until = now + 2 * HOUR;
    const service = build(troubled("pay", () => until, "USDT"));
    const { id } = await armed(service);
    fund("1000000000");
    await pass(service, 3);
    price = 840;
    await pass(service, 200, 60); // over three hours
    const end = service.read(id);
    const held = [...[...mock.agents.values()][0].balances.values()].map(String);
    expect({
      life: end.life,
      stage: end.sales[0].stage,
      payouts: mock.payouts.length,
      held,
    }).toEqual({
      life: "done",
      stage: "landed",
      payouts: 1,
      held: ["0", "0"],
    });
  });

  it("unsold ZEC goes home once the route is back after an hour", async () => {
    const until = now + 2 * HOUR;
    const service = build(troubled("pay", () => until, "ZEC"));
    const { id } = await armed(service);
    fund("1000000000");
    await pass(service, 3);
    await service.stop(id);
    await pass(service, 200, 60);
    await service.stop(id); // pressing it again changes nothing either
    await pass(service, 20, 60);
    expect(mock.payouts).toMatchObject([{ recipient: HOME, amount: "1000000000" }]);
  });

  it("never sells for a fraction of the market price", async () => {
    const api = new AgentApi("mock-key", mock.url);
    const desk = api.desk.bind(api);
    api.desk = (agent, grant) => {
      const real = desk(agent, grant);
      const quote = real.quote.bind(real);
      real.quote = async (...args) => (await quote(...args)) / 20n; // 5% of what it is worth
      return real;
    };
    const service = build(api);
    await armed(service);
    fund("1000000000");
    await pass(service, 3);
    price = 840;
    await pass(service, 60);
    const sent = mock.calls.filter(({ path, key }) => path.endsWith("/swap") && key);
    expect(sent).toHaveLength(0);
  });

  it("does not show a deposit address that NEAR has closed", async () => {
    const service = build();
    const { id } = await armed(service);
    fund("1000000"); // a small test payment first
    await pass(service, 6);
    const before = mock.calls.filter(({ path }) => path.endsWith("/deposit")).length;
    expect(before).toBe(2);
    mock.expireDeposits();
    await pass(service, 24, 3600);
    const asked = mock.calls.filter(({ path }) => path.endsWith("/deposit")).length;
    expect(service.read(id).deposit === null || asked > before).toBe(true);
  });

  it("gives out no address that stays open longer than the watcher may act", async () => {
    const DAY = 86_400_000;
    const service = build();
    const { id } = await armed(service, "10 ZEC, stop at 850, for 13 days");
    const record = () => stores.at(-1)!.read(id)!.record;
    const { createdAt, expiresAt } = record();
    fund("1000000"); // a small test payment first
    await pass(service, 6);
    const given = [now];
    let { deposits } = record().agent!;
    while (now < createdAt + 12.5 * DAY) {
      if (now >= given.at(-1)! + 4 * DAY) mock.expireDeposits();
      await pass(service, 1, 3600);
      if (record().agent!.deposits > deposits) given.push(now);
      ({ deposits } = record().agent!);
    }
    expect(given.length).toBeGreaterThan(1);
    expect(given.at(-1)! + 4 * DAY).toBeLessThan(expiresAt + 3 * DAY);
    expect(service.read(id).deposit).toBeNull();
  });
});
