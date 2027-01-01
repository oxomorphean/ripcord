import type { Page } from "@playwright/test";
import { MOCK_KEY } from "../scripts/mock-key";
import { fromBase58 } from "../src/lib/base58";
import { NEAR_KEY } from "../src/lib/signed";

export const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
export const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

/**
 * The page accepts nothing but NEAR's own signature, and the stand-in cannot make one. So the browser
 * is made to take the stand-in's key for NEAR's. The page itself has no switch for this.
 */
export async function trustStandIn(page: Page) {
  // Every test is a visitor of its own, or they would share one limit on how often to ask.
  const visitor = Array.from({ length: 4 }, () => Math.floor(Math.random() * 250) + 1).join(".");
  await page.setExtraHTTPHeaders({ "x-forwarded-for": visitor });
  const keys = [NEAR_KEY, MOCK_KEY].map((key) => [...fromBase58(key)!]);
  await page.addInitScript(([near, standIn]) => {
    const known = crypto.subtle.importKey.bind(crypto.subtle) as (...a: unknown[]) => unknown;
    crypto.subtle.importKey = ((format: string, key: unknown, ...rest: unknown[]) =>
      known(
        format,
        key instanceof Uint8Array && key.join() === near.join() ? new Uint8Array(standIn) : key,
        ...rest,
      )) as typeof crypto.subtle.importKey;
  }, keys);
}

/** What the stand-in starts with. */
export interface Purse {
  /** Whether it knows this site from an earlier visit. */
  known?: boolean;
  /** It locks itself after 15 minutes. */
  locked?: boolean;
  shielded?: number;
  transparent?: number;
  /** An account on BNB Chain. */
  dollars?: string;
  /** What a payment leaves over cannot be spent until three blocks later. */
  slowChange?: boolean;
  /** Chrome has updated it. This page no longer reaches it until it is loaded again. */
  updated?: boolean;
}

/**
 * NoirWallet as its source has it (NoirWallet/noir-wallet, dapp-handler.ts, 31 December 2026): reading
 * never opens a window and gets nothing while it is locked, connecting always opens one, a payment asks
 * for the password first, and every refusal has the words the wallet uses. Anything it does not
 * document fails the test.
 */
export async function noir(page: Page, start: Purse = {}) {
  await page.addInitScript(
    ({ home, start }) => {
      const calls: unknown[] = [];
      const windows: string[] = [];
      // Survives a reload, as the wallet does.
      const kept = sessionStorage.getItem("noir");
      const purse = kept
        ? (JSON.parse(kept) as Required<Purse>)
        : {
            known: false,
            locked: false,
            shielded: 100,
            transparent: 0,
            dollars: "",
            slowChange: false,
            updated: false,
            ...start,
          };
      if (kept) purse.updated = false;
      const keep = () => sessionStorage.setItem("noir", JSON.stringify(purse));
      const FEE = 0.00015;
      const stranger = "Not authorized. Call zcash_requestAccounts first.";
      const unlock = () => {
        if (purse.locked) windows.push("password");
        purse.locked = false;
      };
      const answer = (method: string, params?: unknown[]): unknown => {
        const accounts = { transparent: home, shielded: "u1shielded", accounts: [] };
        const [wish] = (params ?? []) as { to: string; amount: string; fundingSource: string }[];
        const from = wish?.fundingSource === "transparent" ? "transparent" : "shielded";
        switch (method) {
          case "zcash_getAccounts":
            return purse.known && !purse.locked ? accounts : null;
          case "zcash_requestAccounts":
            unlock();
            windows.push("connect");
            purse.known = true;
            return accounts;
          case "zcash_getMaxTransfer":
            if (!purse.known || purse.locked) throw new Error(stranger);
            return {
              maxAmount: String(Number(Math.max(0, purse[from] - FEE).toFixed(8))),
              fee: String(FEE),
            };
          case "zcash_sendTransaction":
            if (typeof wish.amount !== "string" || !/^\d+(\.\d{1,8})?$/.test(wish.amount))
              throw new Error('Invalid params: "amount" must be a positive number');
            unlock();
            if (!purse.known) throw new Error(stranger);
            windows.push("pay");
            if (Number(wish.amount) + FEE > purse[from] + 1e-9)
              throw new Error("Insufficient balance for this transaction.");
            purse[from] = purse.slowChange ? 0 : purse[from] - Number(wish.amount) - FEE;
            return "f".repeat(64);
          case "zcash_shieldFunds":
            unlock();
            if (!purse.known) throw new Error(stranger);
            windows.push("shield");
            purse.shielded += purse.transparent - FEE;
            purse.transparent = 0;
            return "e".repeat(64);
          default:
            throw new Error(`Unknown method: ${method}`);
        }
      };
      Object.assign(window, {
        noirCalls: calls,
        noirWindows: windows,
        noirPurse: purse,
        noirwallet: {
          isNoirWallet: true,
          zcash: {
            request: async ({ method, params }: { method: string; params?: unknown[] }) => {
              calls.push({ method, params });
              if (purse.updated) throw new Error("Extension context invalidated.");
              try {
                return answer(method, params);
              } finally {
                keep();
              }
            },
          },
          ...(purse.dollars && {
            ethereum: {
              request: async ({ method }: { method: string }) => {
                if (method !== "eth_requestAccounts") throw new Error(method);
                windows.push("connect BNB");
                return [purse.dollars];
              },
            },
          }),
        },
      });
    },
    { home: HOME, start },
  );
}

interface Inside {
  noirCalls: { method: string; params?: unknown[] }[];
  noirWindows: string[];
  noirPurse: Required<Purse>;
}
export const noirCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as Inside).noirCalls);
/** Every window the owner had to look at, in order. */
export const noirWindows = (page: Page) =>
  page.evaluate(() => (window as unknown as Inside).noirWindows);
export const changePurse = (page: Page, change: Purse) =>
  page.evaluate(
    (next) => void Object.assign((window as unknown as Inside).noirPurse, next),
    change,
  );
