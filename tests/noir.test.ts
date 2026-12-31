import { afterEach, describe, expect, it, vi } from "vitest";
import { Declined, noirPay } from "@/lib/noir";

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
  it("never asks for money when it could not connect", async () => {
    const asked = wallet(() => TX, fail(new Error("locked")));
    await expect(noirPay("t1", "1")).rejects.toBeInstanceOf(Declined);
    expect(asked).toEqual(["zcash_requestAccounts"]);
  });
});
