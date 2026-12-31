import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startNearMock } from "../scripts/near-mock";
import { zecToAtomic } from "@/lib/plan";
import { readSentence } from "@/lib/sentence";
import { DAYS, type Series } from "@/lib/series";
import { AgentApi } from "@/lib/server/agent-api";
import { Service } from "@/lib/server/service";
import { Store } from "@/lib/server/store";
import { softPasskey } from "./passkey";

const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";
const TICK_S = 20;

/** The whole watcher, store and NEAR client included, through real days, with answers that get lost. */
it.each(DAYS)("sells what broke on %s and leaves nothing behind", async (day) => {
  const file = new URL(`../public/days/${day}.json`, import.meta.url);
  const { bars } = JSON.parse(readFileSync(file, "utf8")) as Series;
  const closes = bars.map((bar) => bar[2]);
  const directory = mkdtempSync(join(tmpdir(), "ripcord-crash-"));
  let now = Date.now();
  let price = closes[0];
  const mock = await startNearMock({ price: () => price });
  const store = new Store(directory);
  try {
    const service = new Service({
      store,
      feed: { read: async () => ({ at: now, price, used: ["a", "b"], dropped: [] }) },
      api: new AgentApi("mock-key", mock.url),
      confirm: async (tx, { sales }) => ({
        block: 1,
        amount: BigInt(sales.find((sale) => sale.tx === tx)!.received!),
      }),
      clock: () => now,
    });
    const passkey = softPasskey();
    const text = `12 ZEC, sell a third at -5%, a third at -10%, a third at -15%, to ${ADDRESS}`;
    const { view, intent } = await service.prepare({
      plan: readSentence(text, price).plan,
      returnTo: HOME,
      owner: passkey.owner,
    });
    await service.sign(view.id, passkey.sign(intent.intent), true);
    mock.fund([...mock.agents.keys()][0], "1200000000");
    const step = async () => {
      now += TICK_S * 1000;
      await service.tick();
    };
    let ticks = 0;
    for (const close of closes) {
      price = close;
      for (let s = 0; s < 60; s += TICK_S) {
        if ((ticks += 1) % 7 === 0) mock.trouble.push({ path: "/swap", mode: "drop_after" });
        await step();
      }
      if (service.read(view.id).life === "done") break;
    }
    const { sales } = service.read(view.id);
    // Every level the day closed under for good has to have sold, near its price.
    const low = Math.min(...closes) / closes[0];
    for (const [i, level] of [0.95, 0.9, 0.85].entries())
      if (low < level - 0.02) expect(sales[i], `level ${level}`).toMatchObject({ stage: "landed" });
    for (const sale of sales) expect(sale.price).toBeLessThanOrEqual(sale.level);

    mock.trouble.length = 0;
    if (service.read(view.id).life !== "done") await service.stop(view.id);
    for (let i = 0; i < 60 && service.read(view.id).life !== "done"; i += 1) await step();
    expect(service.read(view.id).life).toBe("done");
    const [agent] = mock.agents.values();
    for (const left of agent.balances.values()) expect(left).toBe(0n);
    const home = mock.payouts.filter(({ chain }) => chain === "zec");
    const back = home.reduce((sum, { amount }) => sum + BigInt(amount), 0n);
    const sold = sales.reduce((sum, { zec }) => sum + zecToAtomic(Number(zec)), 0n);
    expect(back + sold).toBe(1_200_000_000n);
  } finally {
    store.close();
    await mock.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
