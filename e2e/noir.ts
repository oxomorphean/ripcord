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

/** Only the calls NoirWallet documents; anything else fails the test. */
export async function noir(page: Page) {
  await page.addInitScript((home) => {
    const calls: unknown[] = [];
    Object.assign(window, {
      noirCalls: calls,
      noirwallet: {
        isNoirWallet: true,
        zcash: {
          request: async ({ method, params }: { method: string; params?: unknown[] }) => {
            calls.push({ method, params });
            if (method === "zcash_requestAccounts")
              return { transparent: home, shielded: "u1shielded" };
            if (method === "zcash_sendTransaction") return "f".repeat(64);
            throw new Error(method);
          },
        },
      },
    });
  }, HOME);
}

export const noirCalls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { noirCalls: { method: string; params?: unknown[] }[] }).noirCalls,
  );
