import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { freshAddress, startNearMock } from "../scripts/near-mock";
import { MOCK_KEY } from "../scripts/mock-key";
import { fromBase58, toBase58 } from "@/lib/base58";
import { OneClick } from "@/lib/server/oneclick";
import { canCheck, isSigned, readOffer, type Ask, type SignedQuote } from "@/lib/signed";

/** A real answer of 1Click from 31 December 2026, for two well-known public addresses. */
const real = (): SignedQuote =>
  JSON.parse(readFileSync("tests/fixtures/signed-quote.json", "utf8")) as SignedQuote;
const ask: Ask = {
  amount: 500_000_000n,
  into: "USDT",
  pair: {
    to: "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3",
    home: "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1",
  },
  room: 10,
};
/** A minute after NEAR gave it. */
const then = Date.parse("2026-12-31T10:47:56Z");
const refused = (answer: SignedQuote, to: Ask = ask, now = then) =>
  expect(readOffer(answer, to, undefined, now)).rejects.toThrow("not_signed");

describe("the signature of NEAR", () => {
  it("holds for a real quote, and gives the address in it", async () => {
    const answer = real();
    expect(await isSigned(answer)).toBe(true);
    expect(await readOffer(answer, ask, undefined, then)).toMatchObject({
      address: answer.quote.depositAddress,
      amountOut: answer.quote.amountOut,
      minOut: answer.quote.minAmountOut,
      seconds: 460,
      proof: answer,
    });
  });
  it("breaks when anything the owner relies on was changed on the way", async () => {
    const changes: ((answer: SignedQuote) => void)[] = [
      ({ quote }) => (quote.depositAddress = freshAddress()),
      ({ quote }) => (quote.amountOut = `${String(quote.amountOut)}0`),
      ({ quote }) => (quote.minAmountOut = "1"),
      ({ quote }) => (quote.depositMemo = "7"),
      ({ quoteRequest }) => (quoteRequest.recipient = `0x${"1".repeat(40)}`),
      ({ quoteRequest }) => (quoteRequest.refundTo = freshAddress()),
      ({ quoteRequest }) => (quoteRequest.customRecipientMsg = "to somebody else"),
      (answer) => (answer.timestamp = new Date().toISOString()),
      (answer) => (answer.signature = ""),
      (answer) => (answer.signature = `ed25519:${"1".repeat(64)}`),
      (answer) => delete (answer as Partial<SignedQuote>).quote,
    ];
    for (const change of changes) {
      const answer = real();
      change(answer);
      expect(await isSigned(answer)).toBe(false);
      await refused(answer);
    }
  });
  it("does not accept a quote that NEAR signed for another question", async () => {
    await refused(real(), { ...ask, amount: 500_000_001n });
    await refused(real(), { ...ask, into: "USDC" });
    await refused(real(), { ...ask, room: 3 });
    await refused(real(), { ...ask, pair: { ...ask.pair, to: `0x${"1".repeat(40)}` } });
    await refused(real(), { ...ask, pair: { ...ask.pair, home: freshAddress() } });
  });
  it("does not accept an old quote, however well it is signed", async () => {
    await readOffer(real(), ask, undefined, then + 3_000_000);
    await refused(real(), ask, then + 4_000_000);
    await refused(real(), ask, then - 4_000_000);
  });
  it("breaks when any signed field is changed, dropped or made up", async () => {
    // Told about, but neither signed nor used by the page.
    const free = ["depositMode", "confidentiality", "insured", "appFees", "quoteWaitingTimeMs"];
    for (const part of ["quote", "quoteRequest"] as const)
      for (const name of Object.keys(real()[part])) {
        // The quote has a deadline of its own, and that is the one NEAR signs.
        if (free.includes(name) || (part === "quoteRequest" && name === "deadline")) continue;
        for (const value of [undefined, "", 0, null, "1", `${String(real()[part][name])} `]) {
          const answer = real();
          answer[part][name] = value;
          expect(await isSigned(answer), `${part}.${name} = ${String(value)}`).toBe(false);
        }
      }
  });
  it("does not accept a signature of anybody else", async () => {
    const mock = await startNearMock({ price: () => 1000 });
    try {
      const answer = await new OneClick(undefined, mock.url).firm(
        ask.amount,
        ask.into,
        ask.pair,
        ask.room,
      );
      expect((await readOffer(answer, ask, MOCK_KEY)).address).toBe(answer.quote.depositAddress);
      await refused(answer);
    } finally {
      await mock.close();
    }
  });
  it("knows a browser that cannot check it", async () => {
    expect(await canCheck()).toBe(true);
    const old = vi.spyOn(crypto.subtle, "importKey").mockRejectedValue(new Error("unknown"));
    expect(await canCheck()).toBe(false);
    await refused(real());
    old.mockRestore();
  });
});

describe("base58", () => {
  it("goes both ways, zeros in front included", () => {
    for (const bytes of [[0, 0, 7, 255], [1], [0], [], [0x1c, 0xb8, 3]])
      expect([...fromBase58(toBase58(Uint8Array.from(bytes)))!]).toEqual(bytes);
    expect(fromBase58("0OIl")).toBeNull();
  });
});
