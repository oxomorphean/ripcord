import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startNearMock, type NearMock } from "../scripts/near-mock";
import { checkZcash } from "@/lib/address";
import { readSentence } from "@/lib/sentence";
import { AgentApi, createAgentRequest, policyFor } from "@/lib/server/agent-api";
import { OneClick } from "@/lib/server/oneclick";
import { Refusal, Service } from "@/lib/server/service";
import { Store } from "@/lib/server/store";
import { softPasskey } from "./passkey";
import { shieldedAddress } from "./zcash";

const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

let directory: string;
let mock: NearMock;
let price: number | null;
/** What the stand-in quotes, when that should differ from the market. */
let quoted: number | null;
let now: number;
const stores: Store[] = [];

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "ripcord-"));
  price = 1000;
  quoted = null;
  now = Date.now();
  mock = await startNearMock({ price: () => quoted ?? price ?? 0 });
});
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await mock.close();
  rmSync(directory, { recursive: true, force: true });
});

const confirmed: string[] = [];
function build(live = true, key: string | null = null) {
  const store = new Store(directory);
  stores.push(store);
  return new Service({
    store,
    feed: { read: async () => ({ at: now, price, used: ["a", "b"], dropped: [] }) },
    api: live ? new AgentApi("mock-key", mock.url) : null,
    oneclick: new OneClick(key, mock.url),
    confirm: async (tx) => {
      confirmed.push(tx);
      return { block: 77 };
    },
    clock: () => now,
    cost: async () => 0.8,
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

describe("a plan that leaves the ZEC in the wallet", () => {
  const hold = async (service: Service, text = "10 ZEC, stop at 850") =>
    (await service.hold({ plan: plan(text), returnTo: HOME })).view.id;
  const fall = async (service: Service, to = 840) => {
    price = to;
    await pass(service, 6);
  };

  it("asks when the level breaks, and lands once the owner has paid", async () => {
    const service = build(false);
    const id = await hold(service);
    expect(service.read(id)).toMatchObject({ life: "watching", wallet: true, practice: false });
    expect(mock.swaps.size).toBe(0);
    await fall(service);
    expect(service.read(id).sales[0]).toMatchObject({ stage: "ask", zec: "10", offer: null });

    const { offer } = (await service.offer(id)).sales[0];
    // A second click gets the same address, so it cannot be paid twice by mistake.
    expect((await service.offer(id)).sales[0].offer).toEqual(offer);
    expect([...mock.swaps.keys()]).toEqual([offer!.address]);
    expect(mock.swaps.get(offer!.address)).toMatchObject({
      recipient: ADDRESS.toLowerCase(),
      refundTo: HOME,
      amount: 1_000_000_000n,
      confidential: false,
    });

    await service.paid(id, "f".repeat(64));
    expect(mock.swaps.get(offer!.address)!.tx).toBe("f".repeat(64));
    await pass(service, 2, 10);
    expect(service.read(id).sales[0].stage).toBe("paying");
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(service, 4, 10);
    const after = service.read(id);
    expect(after.life).toBe("done");
    expect(after.sales[0]).toMatchObject({ stage: "landed", block: 77 });
    expect(Number(after.sales[0].dollars)).toBeCloseTo(8332.8, 0);
  });

  it("notices a payment nobody told it about, even to an older address", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    const first = (await service.offer(id)).sales[0].offer!.address;
    now += 5 * 60_000;
    const second = (await service.offer(id)).sales[0].offer!.address;
    expect(second).not.toBe(first);
    mock.swaps.get(first)!.state = "KNOWN_DEPOSIT_TX";
    await pass(service, 5, 10);
    expect(service.read(id)).toMatchObject({ life: "done" });
    expect(mock.payouts).toHaveLength(1);
  });

  it("asks again when an announced payment never shows up", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    await service.offer(id);
    await service.paid(id, null);
    await pass(service, 3, 1_000);
    expect(service.read(id).sales[0]).toMatchObject({ stage: "ask", code: "payment_not_seen" });
  });

  it("says so when 1Click sends the ZEC back", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    const { offer } = (await service.offer(id)).sales[0];
    mock.swaps.get(offer!.address)!.state = "REFUNDED";
    await pass(service, 2, 10);
    expect(service.read(id)).toMatchObject({ life: "review", code: "refunded" });
  });

  it("refuses an offer far under the market", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    quoted = 700;
    await expect(service.offer(id)).rejects.toThrow("thin_market");
    expect(service.read(id).sales[0]).toMatchObject({ stage: "ask", offer: null });
    quoted = 835;
    expect((await service.offer(id)).sales[0].offer).not.toBeNull();
  });

  it("sells at once when the owner pulls the cord", async () => {
    const service = build(false);
    const id = await hold(service, "10 ZEC, sell half at -10%, the rest at -20%");
    const { sales } = await service.sell(id);
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ stage: "ask", zec: "10", price: 1000 });
    await expect(service.sell(id)).rejects.toThrow("nothing_to_sell");
    await fall(service, 700);
    expect(service.read(id).sales).toHaveLength(1);
  });

  it("stops without leaving anything behind", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    expect(await service.stop(id)).toMatchObject({ life: "done", sales: [] });
  });

  it("keeps following a payment that was under way when it was stopped", async () => {
    const service = build(false);
    const id = await hold(service);
    await fall(service);
    const { offer } = (await service.offer(id)).sales[0];
    await service.paid(id, "a".repeat(64));
    expect((await service.stop(id)).life).toBe("watching");
    mock.swaps.get(offer!.address)!.state = "KNOWN_DEPOSIT_TX";
    await pass(service, 5, 10);
    expect(service.read(id).life).toBe("done");
    expect(service.read(id).sales[0].stage).toBe("landed");
  });

  it("asks NEAR for the private shard when it has a key", async () => {
    const service = build(false, "jwt");
    expect((await service.market()).sealed).toBe(true);
    const id = await hold(service);
    await fall(service);
    const { offer } = (await service.offer(id)).sales[0];
    expect(mock.swaps.get(offer!.address)!.confidential).toBe(true);
  });

  it("refuses a return address NEAR cannot pay", async () => {
    const service = build(false);
    for (const kind of ["zs", "u"] as const) {
      const returnTo = shieldedAddress(kind);
      expect(await checkZcash(returnTo)).toBe(kind === "zs" ? "sapling" : "unified");
      await expect(service.hold({ plan: plan("10 ZEC, stop at 850"), returnTo })).rejects.toThrow(
        "return_shielded",
      );
    }
  });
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

describe("a practice price drop", () => {
  const noAddress = (text: string) => readSentence(text, 1000).plan;

  it("runs the whole path to dollars without an address", async () => {
    const service = build(false);
    const { view } = await service.practise(
      noAddress("12 ZEC, sell half at -10%, the rest at -20%"),
    );
    await service.drill(view.id);
    await pass(service, 60, 2);
    const after = service.read(view.id);
    expect(after.sales.map((sale) => sale.stage)).toEqual(["landed", "landed"]);
    expect(after.life).toBe("done");
    expect(after.drill).toBe(false);
    // Sold near its own level, not at the bottom of the made-up move.
    expect(Number(after.sales[0].dollars)).toBeGreaterThan(6 * 880);
    expect(Number(after.sales[1].dollars)).toBeGreaterThan(6 * 780);
  });

  it("lifts the price when the plan only has a target", async () => {
    const service = build(false);
    const { view } = await service.practise(noAddress("5 ZEC, take profit 1300"));
    await service.drill(view.id);
    await pass(service, 40, 2);
    expect(service.read(view.id).life).toBe("done");
  });

  it("can never touch a plan with real ZEC", async () => {
    const service = build();
    const { id } = await armed(service);
    mock.fund([...mock.agents.keys()][0], "1000000000");
    await pass(service, 3);
    expect(service.read(id).life).toBe("watching");
    await expect(service.drill(id)).rejects.toThrow("not_practice");
    await pass(service, 20);
    expect(service.read(id).sales).toEqual([]);
  });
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
    await expect(
      build(false).prepare({ ...base, plan: plan("10 ZEC, stop at 850") }),
    ).rejects.toBeInstanceOf(Refusal);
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

describe("practice", () => {
  it("runs without a key and never calls anyone", async () => {
    const service = build(false);
    const { view } = await service.practise(plan("10 ZEC, stop at 850"));
    expect(view).toMatchObject({ practice: true, life: "watching" });
    price = 840;
    await pass(service, 16);
    expect(service.read(view.id)).toMatchObject({
      life: "done",
      sales: [{ stage: "landed", dollars: "8332.8", tx: null }],
    });
    expect(mock.calls).toHaveLength(0);
  });
  it("holds still while no price can be trusted", async () => {
    const service = build(false);
    const { view } = await service.practise(plan("10 ZEC, stop at 850"));
    price = null;
    await pass(service, 10);
    expect(service.read(view.id).sales).toHaveLength(0);
    await expect(service.practise(plan("10 ZEC, stop at 850"))).rejects.toMatchObject({
      code: "no_price",
    });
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
