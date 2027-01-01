import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newRecord } from "@/lib/sale";
import { readSentence } from "@/lib/sentence";

const MINE = JSON.stringify({ id: "my-real-plan", token: "t".repeat(43) });
let shelf: Map<string, string>;
beforeEach(() => {
  shelf = new Map([["ripcord.plan", MINE]]);
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => shelf.get(name) ?? null,
    setItem: (name: string, value: string) => void shelf.set(name, value),
    removeItem: (name: string) => void shelf.delete(name),
  });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("location", {
    hash: `#plan=${"a".repeat(16)}.${"b".repeat(43)}`,
    pathname: "/",
    origin: "https://ripcord.example",
  });
});
afterEach(() => vi.unstubAllGlobals());

it("a link from elsewhere does not take away the key to the plan kept here", async () => {
  const { findKeeper } = await import("@/lib/keeper");
  const found = findKeeper();
  // The server knows no such plan, and the page then lets go of it.
  found?.forget("");
  expect(shelf.get("ripcord.plan")).toBe(MINE);
});

it("keeps the plan of a link for later while real ZEC is watched from this page", async () => {
  const { plan } = readSentence("10 ZEC, stop at 850", 1000);
  const own = newRecord("mine", plan, 1000, "wallet", Date.now());
  shelf = new Map([["ripcord.local", JSON.stringify(own)]]);
  const { findKeeper } = await import("@/lib/keeper");
  expect(findKeeper()?.link).toBeNull();
  expect(JSON.parse(shelf.get("ripcord.plan")!)).toMatchObject({ id: "a".repeat(16) });
  // Nor does that plan hide ZEC that NEAR sent back, which can only be sold again from here.
  vi.stubGlobal("location", { hash: "", pathname: "/", origin: "https://ripcord.example" });
  shelf.set("ripcord.local", JSON.stringify({ ...own, life: "review" }));
  expect(findKeeper()?.link).toBeNull();
  shelf.set("ripcord.local", JSON.stringify({ ...own, life: "done" }));
  expect(findKeeper()?.link).toContain("a".repeat(16));
});
