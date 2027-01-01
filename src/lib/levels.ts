import { triggerPrice, type Plan } from "./plan";
import { unsold, worth, type PlanView, type SaleView } from "./view";
import type { Words } from "./words";

/** One exit of a plan as the chart shows it. */
export interface ChartLevel {
  index: number;
  side: "fall" | "rise";
  price: number;
  trailing: boolean;
  /** Signed distance from the current price, in percent. */
  distance: number;
  /** Dollars this exit would bring in, or did, or null without an amount. */
  dollars: number | null;
  /**
   * `manual`: the owner sold here, so no level was crossed and none is drawn.
   * `back`: the ZEC was returned unsold, so no money stands here.
   * `asking`: its owner has yet to approve, so the money is still a guess.
   */
  fired?: {
    at: number;
    price: number;
    name: string;
    manual: boolean;
    back: boolean;
    asking: boolean;
  };
}

const nameOf = (sale: SaleView, words: Words) => {
  if (sale.dollars) return words.steps.sold;
  if (unsold(sale)) return words.errors[sale.code!];
  return sale.manual ? words.byHand : words.steps.crossed;
};

/** Where the exits of a plan stand, before it is armed and while it runs, and what each brings in. */
export function chartLevels(
  plan: Plan,
  view: PlanView | null,
  price: number,
  /** What the route keeps, in percent. */
  cost: number,
  words: Words,
): ChartLevel[] {
  const held = (view && Number(view.zec)) || (plan.amount ?? 0);
  // Selling by hand takes everything, so the exits it left behind have nothing to say.
  const byHand = view?.sales.some((sale) => sale.manual);
  return plan.exits.flatMap((exit, index) => {
    const sale = view?.sales.find((sold) => sold.exit === index);
    // Neither do those of a plan that is over.
    if (!sale && (byHand || view?.life === "done")) return [];
    // Sold by hand, the money stands where it was sold and not at the level that never broke.
    const level = sale?.manual ? sale.price : (view?.levels[index] ?? triggerPrice(exit, price));
    const from = view ? (exit.trailing ? view.peak : view.reference) : price;
    const planned = held ? held * (exit.share / 100) * level * (1 - cost / 100) : null;
    return {
      index,
      side: exit.side,
      price: level,
      trailing: exit.trailing,
      distance: (level / from - 1) * 100,
      dollars: !sale ? planned : unsold(sale) ? null : worth(sale, cost),
      fired: sale && {
        at: sale.firedAt,
        price: sale.price,
        manual: sale.manual,
        back: unsold(sale),
        asking: sale.stage === "ask",
        name: nameOf(sale, words),
      },
    };
  });
}
