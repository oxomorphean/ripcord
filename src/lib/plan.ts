import { z } from "zod";
import { checkEvm, checkZcash } from "./address";
import { Refusal } from "./refusal";

/**
 * A plan is what one sentence means: how much ZEC, the prices that make it sell, and where the
 * dollars go. Every other part of the app (chart, policy, watcher, rehearsal) reads this shape.
 */

export const ZEC = {
  assetId: "nep141:zec.omft.near",
  symbol: "ZEC",
  decimals: 8,
} as const;

/** The two dollar tokens NEAR Intents pays out natively on BNB Chain. */
export const DOLLARS = {
  USDT: {
    assetId: "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near",
    contract: "0x55d398326f99059ff775485246999027b3197955",
    symbol: "USDT",
    decimals: 18,
  },
  USDC: {
    assetId: "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near",
    contract: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
    symbol: "USDC",
    decimals: 18,
  },
} as const;

export type Dollar = keyof typeof DOLLARS;

export const MOST_EXITS = 4;
export const DEFAULT_DAYS = 30;
/** A grant lives 365 days at most and has to outlast the plan, to send unsold ZEC home. */
export const MAX_DAYS = 360;

/** How far away a level may be. A price can double, but it cannot fall by more than all of itself. */
export const MOST_PERCENT = { fall: 95, rise: 1_000 } as const;

/** A level is a price in dollars or a distance from the price when the plan was armed. */
const levelSchema = z.discriminatedUnion("unit", [
  z.object({ unit: z.literal("percent"), value: z.number().gt(0).max(MOST_PERCENT.rise) }),
  z.object({ unit: z.literal("price"), value: z.number().gt(0).max(1_000_000) }),
]);
export type Level = z.infer<typeof levelSchema>;

/** `fall` sells when the price drops to the level, `rise` when it climbs to it. */
const exitSchema = z.object({
  side: z.enum(["fall", "rise"]),
  level: levelSchema,
  /** Percent of the ZEC this exit sells. Shares on one side never add up to more than 100. */
  share: z.number().gt(0).max(100),
  /** A trailing exit measures its fall from the highest price seen since arming. */
  trailing: z.boolean(),
});
export type Exit = z.infer<typeof exitSchema>;

export const planSchema = z
  .object({
    /** Decimal ZEC, or null while the sentence has no amount. */
    amount: z.number().gt(0).max(1_000_000).nullable(),
    /** One more than can be armed: `problems` has the words for it. */
    exits: z.array(exitSchema).max(MOST_EXITS + 1),
    into: z.enum(["USDT", "USDC"]),
    days: z.number().int().min(1).max(MAX_DAYS),
    address: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/)
      .nullable(),
  })
  .superRefine((plan, context) => {
    for (const side of ["fall", "rise"] as const) {
      const total = plan.exits.filter((x) => x.side === side).reduce((sum, x) => sum + x.share, 0);
      if (total > 100.0001)
        context.addIssue({ code: "custom", message: `shares_over_100_${side}`, path: ["exits"] });
    }
    plan.exits.forEach((exit, index) => {
      if (exit.level.unit === "percent" && exit.level.value > MOST_PERCENT[exit.side])
        context.addIssue({ code: "custom", message: "too_far", path: ["exits", index] });
      if (exit.trailing && (exit.side !== "fall" || exit.level.unit !== "percent"))
        context.addIssue({
          code: "custom",
          message: "trailing_needs_percent_fall",
          path: ["exits", index],
        });
    });
  });
export type Plan = z.infer<typeof planSchema>;

/**
 * How far under its quote a sale may still land, in percent. ZEC needs minutes to arrive, and a swap
 * that misses this is undone. Out at a worse price beats not out at all, so a stop gets more room. On
 * 5 June and 5 February 2026 the price often fell more than 3% in those minutes, seldom 10%.
 */
export const ROOM = { fall: 10, rise: 3 } as const;

/**
 * The most ZEC the owner's signature lets a plan move at once: its amount and 1% more, since a deposit
 * is seldom exact to the last digit.
 */
export const zecLimit = ({ amount }: Plan): bigint => (zecToAtomic(amount ?? 0) * 101n) / 100n;

/** The price at which an exit fires, given the price at arming and the highest price since. */
export function triggerPrice(exit: Exit, reference: number, peak = reference): number {
  if (exit.level.unit === "price") return exit.level.value;
  const base = exit.trailing ? Math.max(reference, peak) : reference;
  const sign = exit.side === "fall" ? -1 : 1;
  return base * (1 + (sign * exit.level.value) / 100);
}

export type Problem =
  | "no_amount"
  | "no_exit"
  | "too_many"
  | "already_crossed"
  | "too_close"
  | "duplicate_level"
  /** These come from reading the sentence, and the plan alone does not show them. */
  | "no_share"
  | "no_end"
  | "which_dollar"
  | "only_price";

/**
 * Reasons a plan cannot be armed at the current price. A stop above the market would sell at once,
 * so it is refused instead of being treated as an order to sell now.
 */
export function problems(plan: Plan, price: number): Problem[] {
  const found = new Set<Problem>();
  if (plan.amount === null) found.add("no_amount");
  if (plan.exits.length === 0) found.add("no_exit");
  if (plan.exits.length > MOST_EXITS) found.add("too_many");
  const seen = new Set<string>();
  for (const exit of plan.exits) {
    const at = triggerPrice(exit, price);
    const distance = exit.side === "fall" ? 1 - at / price : at / price - 1;
    if (distance <= 0) found.add("already_crossed");
    else if (distance < 0.005) found.add("too_close");
    const key = `${exit.side}:${at.toFixed(2)}`;
    if (seen.has(key)) found.add("duplicate_level");
    seen.add(key);
  }
  return [...found];
}

/** Exact decimal string to atomic units. Never goes through floating point. */
export function toAtomic(value: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new Error("invalid_decimal");
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > decimals) throw new Error("too_many_decimals");
  return BigInt(match[1] + fraction.padEnd(decimals, "0"));
}

export function fromAtomic(value: bigint | string, decimals: number): string {
  const digits = BigInt(value)
    .toString()
    .padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A plan amount is typed by a person, so eight decimals is all it can carry. */
export function zecToAtomic(amount: number): bigint {
  return toAtomic(amount.toFixed(ZEC.decimals), ZEC.decimals);
}

/** Cut to four decimals, never rounded up: what a wallet holds has to cover it. */
export const whole = (zec: number) => Math.floor(zec * 10_000 + 1e-6) / 10_000;

/** Checks a plan that came from outside against the price now, and says what is wrong with it. */
export function checkPlan(input: unknown, price: number): Plan {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) throw new Refusal("bad_plan");
  const [problem] = problems(parsed.data, price);
  if (problem) throw new Refusal(problem);
  return parsed.data;
}

const CONTRACTS = Object.values(DOLLARS).map((dollar) => dollar.contract);

/** Both addresses are checked before anything is armed, because neither can be changed later. */
export async function addressProblem(to: string | null, home: string): Promise<string | null> {
  if (!to) return "no_address";
  const checked = checkEvm(to, CONTRACTS);
  if (checked !== "ok") return `address_${checked}`;
  const kind = await checkZcash(home);
  if (!kind) return "return_invalid";
  // NEAR can pay transparent Zcash addresses only. ZEC sent back to any other would be stuck.
  return kind === "transparent" ? null : "return_shielded";
}
