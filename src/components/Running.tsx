"use client";

import { useEffect, useState } from "react";
import { shorten } from "@/lib/address";
import { WATCH_RULES } from "@/lib/engine";
import { needsPage, unsold, type MarketView, type PlanView, type SaleView } from "@/lib/view";
import { formatZec, type Words } from "@/lib/words";
import { Awake, Ringable, Dozing, type useAwake } from "./Awake";
import { Copy, Problem } from "./Bits";
import { Approve, Deposit, type PayDesk } from "./Pay";
import { Mishap, Sale } from "./Sale";

const STALE_MS = 45_000;
/** Prices come every 5 seconds, so by now a few are missing. */
const MISSED_MS = 15_000;
const HOLD_S = WATCH_RULES.holdMs / 1000;
const open = (sale: SaleView) => sale.stage !== "landed" && sale.stage !== "review";

/** What an armed plan is doing now, and the proof of what it did. */
export function Running({
  view,
  link,
  market,
  cost,
  words,
  error,
  onStop,
  onDrill,
  onSell,
  pay,
  awake,
  onNew,
}: {
  view: PlanView;
  /** Opens a server plan in another browser. Whoever holds it can stop the plan or sell early, but
   * the money still only goes to the addresses it was armed with. */
  link: string | null;
  market: MarketView | null;
  /** What the route takes, in percent. */
  cost: number;
  words: Words;
  error: string | null;
  onStop: () => void;
  onDrill: () => void;
  onSell: () => void;
  pay: PayDesk;
  awake: ReturnType<typeof useAwake>;
  onNew: () => void;
}) {
  const late = view.life === "returning" && view.code === "late_deposit";
  // The dollars are there and nothing is left. Only the chain's own word is still to come.
  const through =
    view.wallet && Number(view.left) === 0 && view.sales.every((sale) => sale.stage === "landed");
  const life = through ? "done" : view.life;
  const over = life === "done" || life === "review" || late;
  const [now, setNow] = useState(view.priceAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);
  // Whatever went wrong, no new price means nobody is watching, and the owner has to know.
  const silent = now - view.priceAt;
  const stale = life === "watching" && silent > STALE_MS;
  // Stopped or out of time, and only waiting for a payment that was already made.
  const out = Math.max(now, view.priceAt) >= view.expiresAt;
  const asked = view.sales.find((sale) => sale.stage === "ask");
  const ending = life === "watching" && out && !asked;
  const unused = life === "done" && view.sales.length === 0;
  // Selling again would wake the levels that a stopped plan still had.
  const shut = out && Number(view.left) > 0;
  const again = !shut && view.wallet && view.sales.some((sale) => sale.code === "refunded");
  return (
    <div className="running">
      <div className="running-state">
        <p className="state" data-life={stale ? "review" : unused ? undefined : life}>
          <span className="lamp" aria-hidden="true" />
          <b>
            {asked
              ? words.askTitle
              : view.sales.some(unsold)
                ? words.running.review
                : life === "watching" && view.sales.some(open)
                  ? words.selling
                  : stale
                    ? words.notWatching
                    : unused && !out
                      ? words.stopped
                      : words.running[life]}
          </b>
          <span>
            {view.practice
              ? words.running.practice
              : view.wallet
                ? words.running.wallet
                : words.running.live}
          </span>
          {view.life === "watching" && view.crossedAt !== null && !view.sales.some(open) && (
            <span className="checking">
              {words.checking(
                Math.max(0, HOLD_S - Math.round((view.priceAt - view.crossedAt) / 1000)),
                view.wallet,
              )}
            </span>
          )}
          {view.drill && <span className="made-up">{words.madeUp}</span>}
          {stale ? (
            <span className="error" role="alert">
              {words.stale(Math.round(silent / 1000))}
            </span>
          ) : (
            life === "watching" &&
            !view.drill &&
            silent < MISSED_MS &&
            market?.price && <span>{words.sources(market.sources.length)}</span>
          )}
        </p>
        {needsPage(view) && !out && !asked && Number(view.left) > 0 && (
          <p className="hint">
            {words.keepOpen} <Ringable words={words} /> <Awake words={words} {...awake} />{" "}
            <Dozing words={words} />
          </p>
        )}
        {view.unwatched && !view.practice && !over && (
          <p className="hint">{words.unwatched(view.unwatched.from, view.unwatched.to)}</p>
        )}
        {late && <p className="hint">{words.late}</p>}
        {!view.practice && view.returnTo && Number(view.back?.zec) > 0 && (
          <p className="hint">
            {(view.back?.stage === "landed" ? words.wentHome : words.goesHome)(
              formatZec(Number(view.back?.zec)),
              shorten(view.returnTo),
            )}
          </p>
        )}
        {view.practice && view.sales.length > 0 && !market?.live && (
          <p className="hint">{words.practiceSale}</p>
        )}
        {ending && <p className="hint">{words.ending}</p>}
        {(ending || life === "done") && view.stray && (
          <p className="hint">
            {words.stray(shorten(view.stray), shorten(view.plan.address ?? ""))}
          </p>
        )}
        {link && !over && <Copy text={link} name={words.keep} words={words} />}
        {/* Next to its sale is where ZEC that brought no dollars is told. */}
        {view.life === "review" && !(view.wallet && view.sales.some(unsold)) && (
          <p className="error">
            {words.reviewBody} {view.code && <code>{view.code}</code>}
          </p>
        )}
        <Problem>{error}</Problem>
        <div className="actions">
          {over ? (
            <button className={again ? "quiet" : "solid"} onClick={onNew}>
              {words.newPlan}
            </button>
          ) : (
            view.life !== "returning" &&
            !ending && (
              <>
                {view.practice && view.life === "watching" && !view.drill && (
                  <button className="solid" onClick={onDrill}>
                    {view.plan.exits.some((exit) => exit.side === "fall") ? words.drop : words.lift}
                  </button>
                )}
                {!view.practice && !out && view.life === "watching" && Number(view.left) > 0 && (
                  <button className="quiet" onClick={onSell}>
                    {words.sellNow}
                  </button>
                )}
                <button className="quiet" onClick={onStop}>
                  {view.practice || view.wallet || view.life === "signing"
                    ? words.stop
                    : words.stopLive}
                </button>
              </>
            )
          )}
        </div>
      </div>
      {view.deposit && !over && view.life !== "returning" && view.sales.length === 0 && (
        <Deposit key={view.zec} view={view} words={words} />
      )}
      {view.sales.length > 0 && (
        <ol className="sales">
          {view.sales.map((sale) => (
            <li key={`${sale.exit}-${sale.firedAt}`}>
              <Sale sale={sale} view={view} cost={cost} words={words} now={now} />
              <Mishap sale={sale} view={view} again={!shut} words={words} pay={pay} />
              {/* One at a time, so that two broken levels never open two payments at once. */}
              {sale === asked && <Approve sale={sale} view={view} words={words} pay={pay} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
