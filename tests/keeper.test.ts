import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
});
afterEach(() => vi.unstubAllGlobals());

it("a link from elsewhere does not take away the key to the plan kept here", async () => {
  vi.stubGlobal("location", {
    hash: `#plan=${"a".repeat(16)}.${"b".repeat(43)}`,
    pathname: "/",
    origin: "https://ripcord.example",
  });
  const { findKeeper } = await import("@/lib/keeper");
  const found = findKeeper();
  // The server knows no such plan, and the page then lets go of it.
  found?.forget("");
  expect(shelf.get("ripcord.plan")).toBe(MINE);
});
