import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { beat, findKeeper, localDesk, type Keeper } from "@/lib/keeper";
import { Refusal } from "@/lib/refusal";
import { pace, type PlanView } from "@/lib/view";
import type { PayDesk } from "./Pay";
import type { Trace } from "./PlanChart";

/** The words an armed plan was written in. They stay in this browser, like the plan. */
const SAID = "ripcord.words";

/** The plan that runs, whoever looks after it. `onAsk` is called when a sale begins to wait for a yes. */
export function useArmed(onAsk: () => void) {
  const [keeper, setKeeper] = useState<Keeper | null>(null);
  const [view, setView] = useState<PlanView | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [said, setSaid] = useState("");

  // A plan armed from this browser is found again after a reload.
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const known = findKeeper();
    if (!known) return;
    const find = () =>
      void known
        .read()
        .then((next) => {
          if (gone) return;
          setKeeper(known);
          setSaid(localStorage.getItem(SAID) ?? "");
          setView(next);
          setPoints(next.priceAt > next.createdAt ? [[next.priceAt, next.price]] : []);
        })
        .catch((problem) => {
          if (problem instanceof Refusal && problem.code === "not_found") known.forget();
          // Anything else passes, and a plan that does not show looks like a plan that is gone.
          else if (!gone) timer = setTimeout(find, 3_000);
        });
    find();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);

  const lastAsk = useRef(0);
  const follow = useCallback(
    (next: PlanView) => {
      setView(next);
      const ask = next.sales.findLast((sale) => sale.stage === "ask")?.firedAt ?? 0;
      if (ask > lastAsk.current) onAsk();
      lastAsk.current = Math.max(ask, lastAsk.current);
      setPoints((known) =>
        next.priceAt > (known.at(-1)?.[0] ?? next.createdAt)
          ? [...known.slice(-2_000), [next.priceAt, next.price]]
          : known,
      );
    },
    [onAsk],
  );

  const life = view?.life;
  const every = view ? pace(view) : 0;
  useEffect(() => {
    if (!keeper || !every || life === "done" || life === "review") return;
    let gone = false;
    let busy = false;
    const stop = beat(every, () => {
      if (busy) return;
      busy = true;
      void keeper
        .read()
        .then((next) => !gone && follow(next))
        .catch(() => {})
        .finally(() => (busy = false));
    });
    return () => {
      gone = true;
      stop();
    };
  }, [keeper, life, every, follow]);

  /** One step of a sale from the wallet, shown as soon as it is written down. */
  const pay = useMemo<PayDesk>(() => {
    const shown = async (step: Promise<PlanView>) => {
      const next = await step;
      follow(next);
      return next;
    };
    return {
      offer: () => shown(localDesk().offer()),
      paid: (address, tx) => shown(localDesk().paid(address, tx)),
      unpaid: (address) => shown(localDesk().unpaid(address)),
      again: () => shown(localDesk().again()),
      less: (zec) => shown(localDesk().less(zec)),
      walletOpen: (open, byItself) => shown(localDesk().walletOpen(open, byItself)),
    };
  }, [follow]);

  /* A drill moves only this plan's price; the page still knows the real one. */
  const trace: Trace | null = useMemo(
    () =>
      view && {
        since: view.createdAt,
        armed: view.life !== "signing" && view.life !== "funding",
        points: [[view.createdAt, view.reference], ...points],
      },
    [view, points],
  );

  return {
    keeper,
    view,
    trace,
    said,
    follow,
    pay,
    start(next: Keeper, first: PlanView, text: string) {
      setKeeper(next);
      setView(first);
      setPoints([]);
      setSaid(text);
      localStorage.setItem(SAID, text);
    },
    forget() {
      keeper?.forget(view?.id);
      localStorage.removeItem(SAID);
      setKeeper(null);
      setView(null);
    },
  };
}
