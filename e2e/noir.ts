import type { Page } from "@playwright/test";

export const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
export const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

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
