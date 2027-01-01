import { api, LEAST_QUOTE, roundSize, USUAL, type Ticket } from "./client";
import type { SwapStatus } from "./hold";
import { LocalDesk } from "./local";
import { Refusal } from "./refusal";
import { canCheck, isRecent, isSigned, readOffer, type SignedQuote } from "./signed";
import type { PlanView } from "./view";

/**
 * Whatever looks after the plan on screen: this browser itself, or the server for a plan that sells
 * on its own. The page does not have to know which.
 */
export interface Keeper {
  /** Opens a server plan in another browser. A plan kept here has no link, because it is only here. */
  link: string | null;
  read(): Promise<PlanView>;
  sell(): Promise<PlanView>;
  stop(): Promise<PlanView>;
  /** Lets go of this plan only: another tab may look after a newer one by now. */
  forget(id?: string): void;
}

const TICKET = "ripcord.plan";

/** A browser that blocks site data throws at the mere mention of its storage. */
function storage(): Storage {
  try {
    return localStorage;
  } catch {
    throw new Refusal("no_storage");
  }
}

let desk: LocalDesk | null = null;
export function localDesk(): LocalDesk {
  desk ??= new LocalDesk({
    storage: storage(),
    lock: (work) => navigator.locks.request("ripcord.local", work) as ReturnType<typeof work>,
    price: async () => (await api.market()).price,
    cost: async (amount, into) =>
      (await api.quote(Number(amount) / 1e8, into).catch(() => USUAL)).cost,
    check: async (zec, into) => {
      // Found out now, and not when the ZEC has to be sold.
      if (!(await canCheck())) throw new Refusal("old_browser");
      if (roundSize(zec) < LEAST_QUOTE) throw new Refusal("route_refused");
      const { signed, cost } = await api.quote(zec, into);
      // If NEAR signs with a new key one day, this page would refuse every sale from then on.
      if (!(await isSigned(signed))) throw new Refusal("signature_changed");
      if (!isRecent(signed)) throw new Refusal("clock_wrong");
      return { cost };
    },
    swaps: {
      firm: async (amount, into, pair, room) =>
        readOffer(
          await api.swap<SignedQuote>("firm", { amount: amount.toString(), into, pair, room }),
          { amount, into, pair, room },
        ),
      status: (address) => api.swap<SwapStatus>("status", { address }),
      submit: (address, tx) => api.swap("submit", { address, tx }),
    },
    confirm: async (tx, { plan }) => {
      const { block, amount } = await api.swap<{
        block: number | null;
        amount: string | null;
      }>("payout", {
        tx,
        into: plan.into,
        to: plan.address,
      });
      return block === null || amount === null ? null : { block, amount: BigInt(amount) };
    },
    clock: Date.now,
    id: () => crypto.randomUUID(),
  });
  return desk;
}

export function localKeeper(): Keeper {
  const own = localDesk();
  return {
    link: null,
    read: () => own.read(),
    sell: () => own.sell(),
    stop: () => own.stop(),
    forget: (id) => void own.drop(id),
  };
}

export function serverKeeper(ticket: Ticket, keep = true): Keeper {
  if (keep) localStorage.setItem(TICKET, JSON.stringify(ticket));
  return {
    link: `${location.origin}/#plan=${ticket.id}.${ticket.token}`,
    read: () => api.read(ticket),
    sell: () => api.sell(ticket),
    stop: () => api.stop(ticket),
    forget: () => {
      if (localStorage.getItem(TICKET) === JSON.stringify(ticket)) localStorage.removeItem(TICKET);
    },
  };
}

/** Finds the plan this browser was looking after before a reload, or the one a private link names. */
export function findKeeper(): Keeper | null {
  try {
    return lookForKeeper();
  } catch {
    // Nothing is kept here, so there is nothing to find.
    return null;
  }
}

function lookForKeeper(): Keeper | null {
  // A private link carries the plan after the #, which browsers never send to a server.
  const [, id, token] = /^#plan=([\w-]{10,40})\.([\w-]{20,100})$/.exec(location.hash) ?? [];
  if (id) history.replaceState(null, "", location.pathname);
  // The token kept here is the only way to its plan, so a link shows another one but never replaces it.
  const linked = id ? serverKeeper({ id, token }, !localStorage.getItem(TICKET)) : null;
  // Real ZEC watched from this page comes first: nothing else watches it. A practice plan, or one that
  // is over, must not stand in front of a plan that a private link names.
  const own = localDesk().peek();
  if (own?.wallet && own.life === "watching") return localKeeper();
  if (linked) return linked;
  // ZEC that came back can only be sold again from here.
  if (own?.wallet && own.life === "review") return localKeeper();
  try {
    const saved = localStorage.getItem(TICKET);
    if (saved) return serverKeeper(JSON.parse(saved) as Ticket);
  } catch {
    localStorage.removeItem(TICKET);
  }
  return own ? localKeeper() : null;
}

/** Calls `work` at a steady pace, also while the page is in the background. */
export function beat(everyMs: number, work: () => void): () => void {
  const worker = new Worker("/beat.js");
  worker.onmessage = work;
  worker.postMessage(everyMs);
  return () => worker.terminate();
}
