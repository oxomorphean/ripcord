import { describe, expect, it } from "vitest";
import { PriceFeed } from "@/lib/server/prices";

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A source that answers with these prices, each after its own wait. */
function source(name: string, answers: { price: number; wait?: number; age?: number }[]) {
  let asked = 0;
  return {
    name,
    every: 0,
    async read() {
      const { price, wait = 0, age = 0 } = answers[Math.min(asked++, answers.length - 1)];
      const at = Date.now() - age;
      await later(wait);
      if (price < 0) throw new Error("down");
      return { price, at };
    },
  };
}
const feed = (...sources: ReturnType<typeof source>[]) => new PriceFeed(sources, Date.now, 40);

describe("reading the price", () => {
  it("does not wait for one slow source when the others agree", async () => {
    const prices = feed(
      source("a", [{ price: 1000 }]),
      source("b", [{ price: 1002 }]),
      source("slow", [{ price: 1001, wait: 400 }]),
    );
    const from = Date.now();
    expect(await prices.read()).toMatchObject({ price: 1001, used: ["a", "b"] });
    expect(Date.now() - from).toBeLessThan(300);
    // Its answer still counts once it is there.
    await later(450);
    expect((await prices.read()).used).toHaveLength(3);
  });
  it("waits when there is no price without the slow one", async () => {
    const prices = feed(
      source("a", [{ price: 1000 }]),
      source("slow", [{ price: 1001, wait: 120 }]),
    );
    expect((await prices.read()).price).toBe(1000.5);
  });
  it("keeps the newest quote when an old answer comes in last", async () => {
    let now = 1_000_000;
    let answer!: (quote: { price: number; at: number }) => void;
    const first = new Promise<{ price: number; at: number }>((done) => (answer = done));
    let asked = 0;
    const late = {
      name: "late",
      every: 4_000,
      read: async (at: number) => (asked++ ? { price: 1008, at } : first),
    };
    const steady = (name: string, price: number) => ({
      name,
      every: 0,
      read: async (at: number) => ({ price, at }),
    });
    const prices = new PriceFeed([steady("a", 1000), steady("b", 1010), late], () => now, 20);
    expect((await prices.read()).price).toBe(1005);
    now += 5_000;
    expect((await prices.read()).price).toBe(1008);
    answer({ price: 990, at: 1_000_000 });
    await later(5);
    now += 1_000;
    expect((await prices.read()).price).toBe(1008);
    expect(asked).toBe(2);
  });
  it("says nothing when the sources are down", async () => {
    expect(
      (await feed(source("a", [{ price: -1 }]), source("b", [{ price: 5 }])).read()).price,
    ).toBe(null);
  });
});
