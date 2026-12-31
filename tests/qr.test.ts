import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { qr } from "@/lib/qr";

/** Each of these was drawn and read back correctly by the QR detector in macOS. */
const READ_BACK: Record<number, string> = {
  14: "50db25d9075a063f",
  26: "acda4e6ae577b7ff",
  42: "011182d719e66049",
  62: "495237f15e453ea3",
  84: "b863d1e9ff864d32",
  106: "66814ce2b09bd4a5",
  122: "d359fc3f766d4564",
  152: "574a649de28102dd",
  180: "640337a4a44634bf",
  213: "49131d16eb2ff3e9",
};

const text = (length: number) =>
  `zcash:t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1?amount=12.5&x=${"Ab3/".repeat(60)}`.slice(0, length);
const digest = (length: number) =>
  createHash("sha256")
    .update(
      qr(text(length))
        .map((row) => row.map(Number).join(""))
        .join("\n"),
    )
    .digest("hex")
    .slice(0, 16);

it("draws every size exactly as it was when a camera library read it", () => {
  for (const [length, hash] of Object.entries(READ_BACK)) expect(digest(Number(length))).toBe(hash);
});

it("refuses text that does not fit", () => {
  expect(() => qr("x".repeat(214))).toThrow("too_long");
});
