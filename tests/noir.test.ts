import { afterEach, describe, expect, it, vi } from "vitest";
import { Declined, noirLost, noirMost, noirPay } from "@/lib/noir";
import { WORDS, formatZec } from "@/lib/words";

const TX = "ab".repeat(32);
afterEach(() => vi.unstubAllGlobals());

/** NoirWallet as it could answer. Only a real one shows how it does. */
function wallet(send: () => unknown, connect: () => unknown = () => ({ transparent: "t1" })) {
  const asked: string[] = [];
  const request = async ({ method }: { method: string }) => {
    asked.push(method);
    return method === "zcash_sendTransaction" ? send() : connect();
  };
  vi.stubGlobal("window", { noirwallet: { isNoirWallet: true, zcash: { request } } });
  return asked;
}
const fail = (problem: unknown) => () => {
  throw problem;
};

describe("paying with NoirWallet", () => {
  it("finds the transaction id in a text or in an object", async () => {
    for (const answer of [TX, { txid: TX }, { status: "ok", hash: TX.toUpperCase() }]) {
      wallet(() => answer);
      expect((await noirPay("t1", "1"))?.toLowerCase()).toBe(TX);
    }
  });
  it("counts an answer it cannot read as sent", async () => {
    for (const answer of [undefined, null, true, "pending", { ok: true }, [1]]) {
      wallet(() => answer);
      expect(await noirPay("t1", "1")).toBeNull();
    }
  });
  it("says that nothing was sent only when the wallet says so", async () => {
    for (const no of [
      { code: 4001 },
      new Error("User rejected the request"),
      new Error("Request denied"),
      new Error("Insufficient shielded balance"),
    ]) {
      wallet(fail(no));
      await expect(noirPay("t1", "1")).rejects.toBeInstanceOf(Declined);
    }
    for (const unclear of [new Error("Port closed"), "broken", undefined, { code: -32603 }]) {
      wallet(fail(unclear));
      const problem = await noirPay("t1", "1").then(
        () => "sent",
        (reason: unknown) => reason,
      );
      expect(problem).not.toBe("sent");
      expect(problem).not.toBeInstanceOf(Declined);
    }
  });
  it("asks to connect only when the wallet does not know the page, and then once", async () => {
    const stranger = new Error("Not authorized. Call zcash_requestAccounts first.");
    let known = false;
    const asked = wallet(
      () => {
        if (!known) throw stranger;
        return TX;
      },
      () => {
        known = true;
        return { transparent: "t1" };
      },
    );
    expect(await noirPay("t1", "1")).toBe(TX);
    expect(asked).toEqual([
      "zcash_sendTransaction",
      "zcash_requestAccounts",
      "zcash_sendTransaction",
    ]);
    const again = wallet(fail(stranger));
    await expect(noirPay("t1", "1")).rejects.toBeInstanceOf(Declined);
    expect(again).toHaveLength(3);
  });
  it("never asks twice for money when it could not connect", async () => {
    const asked = wallet(fail(new Error("Wallet is locked")), fail(new Error("closed")));
    await expect(noirPay("t1", "1")).rejects.toBeInstanceOf(Declined);
    expect(asked).toEqual(["zcash_sendTransaction", "zcash_requestAccounts"]);
  });
  it("tells the wallet's reasons apart, in the wallet's own words", async () => {
    // Copied from NoirWallet/noir-wallet as of 31 December 2026.
    for (const [text, why] of [
      ["User rejected the transaction", "said_no"],
      ["User cancelled the unlock request.", "said_no"],
      ["Payment changed. Review the transaction again.", "said_no"],
      ["Wallet account or site connection changed. Reconnect and try again.", "said_no"],
      ["Transparent funding is not supported by Keystone hardware wallets.", "said_no"],
      ["Insufficient balance for this transaction.", "short"],
      ["Not enough balance to cover the amount and network fee.", "short"],
      ["Wallet is temporarily busy. Please try again in a moment.", "busy"],
      ["Wallet is syncing. Please try again after sync completes.", "busy"],
      ["Wait for Zcash sync to finish and try again.", "busy"],
    ]) {
      const asked = wallet(fail(new Error(text)));
      const problem = await noirPay("t1", "1").catch((reason: unknown) => reason);
      expect(problem, text).toBeInstanceOf(Declined);
      expect((problem as Declined).why, text).toBe(why);
      // A window that its owner closed does not come back by itself.
      expect(asked, text).toEqual(["zcash_sendTransaction"]);
    }
    for (const text of [
      "Transaction status is not available yet. Check Activity before trying again.",
      "Transaction submission could not be confirmed. Check Activity before trying again.",
      "Noir Wallet request timed out.",
      "Payment is already being processed.",
      "rejected: transaction already in mempool",
    ]) {
      const asked = wallet(fail(new Error(text)));
      const problem = await noirPay("t1", "1").catch((reason: unknown) => reason);
      expect(problem, text).not.toBeInstanceOf(Declined);
      expect(asked, text).toEqual(["zcash_sendTransaction"]);
    }
  });
  it("knows a window that closed by itself from a no", async () => {
    vi.useFakeTimers();
    for (const [minutes, why] of [
      [1, "said_no"],
      [2, "late"],
    ] as const) {
      wallet(() => {
        vi.advanceTimersByTime(minutes * 60_000);
        throw new Error("User rejected the transaction");
      });
      await expect(noirPay("t1", "1")).rejects.toMatchObject({ why });
    }
    vi.useRealTimers();
  });
  it("notices that an update has cut the page off, and nothing else", async () => {
    const dead = fail(new Error("Extension context invalidated."));
    wallet(dead, dead);
    expect(await noirLost()).toBe(true);
    // The very payment may have been on its way when that happened.
    await expect(noirPay("t1", "1")).rejects.not.toBeInstanceOf(Declined);
    wallet(dead, () => null);
    expect(await noirLost()).toBe(false);
    wallet(dead, fail(new Error("Wallet is locked")));
    expect(await noirLost()).toBe(false);
  });
  it("says how much one payment can be, and nothing when the wallet does not know", async () => {
    const purse = (answer: () => unknown, home: unknown = { transparent: "t1me" }) =>
      vi.stubGlobal("window", {
        noirwallet: {
          isNoirWallet: true,
          zcash: {
            request: async ({ method }: { method: string }) =>
              method === "zcash_getAccounts" ? home : answer(),
          },
        },
      });
    purse(() => ({ maxAmount: "11.99985", fee: "0.00015" }));
    expect(await noirMost()).toBe(11.99985);
    purse(fail(new Error("Insufficient funds")));
    expect(await noirMost()).toBe(0);
    purse(fail(new Error("Wallet is syncing")));
    expect(await noirMost()).toBeNull();
    purse(() => ({ maxAmount: "5" }), null);
    expect(await noirMost()).toBeNull();
    vi.useFakeTimers();
    purse(() => new Promise(() => {}));
    const slow = noirMost();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await slow).toBeNull();
    vi.useRealTimers();
  });
});

it("does not take a large holding for an empty one", () => {
  for (const words of Object.values(WORDS)) {
    expect(words.walletHolds(formatZec(1234.5), "2,000")).toContain("1,234.5");
    expect(words.walletHolds(formatZec(0), "2")).not.toContain("0 ZEC");
  }
});
