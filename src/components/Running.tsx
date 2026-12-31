"use client";

import { useEffect, useState } from "react";
import { shorten } from "@/lib/address";
import { WATCH_RULES } from "@/lib/engine";
import type { SignedQuote } from "@/lib/signed";
import {
  needsPage,
  unsold,
  worth,
  type MarketView,
  type PlanView,
  type SaleView,
} from "@/lib/view";
import { formatMoney, formatPrice, formatZec, type Words } from "@/lib/words";
import { Awake, Ringable, Dozing, type useAwake } from "./Awake";
import { Approve, Deposit, Shield, type PayDesk } from "./Pay";

const time = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

const STALE_MS = 45_000;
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
  const [kept, setKept] = useState(false);
  const [now, setNow] = useState(view.priceAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);
  // Whatever went wrong, no new price means nobody is watching, and the owner has to know.
  const stale = life === "watching" && now - view.priceAt > STALE_MS;
  // Stopped or out of time, and only waiting for a payment that was already made.
  const ending = life === "watching" && Math.max(now, view.priceAt) >= view.expiresAt;
  // Selling again would wake the levels that a stopped plan still had.
  const shut = Math.max(now, view.priceAt) >= view.expiresAt && Number(view.left) > 0;
  const again = !shut && view.wallet && view.sales.some((sale) => sale.code === "refunded");
  // One at a time, so that two broken levels never open two payments at once.
  const asked = view.sales.find((sale) => sale.stage === "ask");
  return (
    <div className="running">
      <div className="running-state">
        <p className="state" data-life={life}>
          <span className="lamp" aria-hidden="true" />
          <b>
            {view.sales.some((sale) => sale.stage === "ask")
              ? words.askTitle
              : view.sales.some(unsold)
                ? words.running.review
                : life === "watching" && view.sales.some(open)
                  ? words.selling
                  : words.running[life]}
          </b>
          <span>
            {view.practice
              ? words.running.practice
              : view.wallet
                ? words.running.wallet
                : words.running.live}
          </span>
          {life === "watching" && !view.practice && !ending && (
            <span>{words.until(view.expiresAt)}</span>
          )}
          {view.life === "watching" && view.crossedAt !== null && !view.sales.some(open) && (
            <span className="checking">
              {words.checking(Math.round((view.priceAt - view.crossedAt) / 1000), HOLD_S)}
            </span>
          )}
          {view.drill && <span className="made-up">{words.madeUp}</span>}
          {stale ? (
            <span className="error" role="alert">
              {words.stale(Math.round((now - view.priceAt) / 1000))}
            </span>
          ) : (
            life === "watching" &&
            !view.drill &&
            market?.price && <span>{words.sources(market.sources.length)}</span>
          )}
        </p>
        {needsPage(view) && Number(view.left) > 0 && (
          <p className="hint">
            {words.keepOpen} <Ringable words={words} /> <Awake words={words} {...awake} />
          </p>
        )}
        {needsPage(view) && !view.practice && Number(view.left) > 0 && (
          <p className="hint doze">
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
        {link && !over && (
          <button
            className="link"
            onClick={() =>
              navigator.clipboard.writeText(link).then(
                () => setKept(true),
                () => setKept(false),
              )
            }
          >
            {kept ? words.copied : words.keep}
          </button>
        )}
        {/* Next to its sale is where ZEC that brought no dollars is told. */}
        {view.life === "review" && !(view.wallet && view.sales.some(unsold)) && (
          <p className="error">
            {words.reviewBody} {view.code && <code>{view.code}</code>}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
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
                {!view.practice && view.life === "watching" && Number(view.left) > 0 && (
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
              {sale.unseen && (
                <button
                  className="link"
                  onClick={() => void pay.unpaid(sale.unseen!).catch(() => {})}
                >
                  {words.notSent}
                </button>
              )}
              {view.wallet && sale.code === "refunded" && (
                <div className="approve">
                  <p className="error">{words.refundedSale}</p>
                  <div className="actions">
                    {!shut && (
                      <button className="solid" onClick={() => void pay.again().catch(() => {})}>
                        {words.sellAgain}
                      </button>
                    )}
                    <Shield words={words} />
                  </div>
                </div>
              )}
              {sale.proof && <Proof quote={sale.proof} words={words} />}
              {sale === asked && <Approve sale={sale} view={view} words={words} pay={pay} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** NEAR keeps a swap that failed. What its owner can show for it is the quote that NEAR signed. */
function Proof({ quote, words }: { quote: SignedQuote; words: Words }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="approve">
      <p className="error">{words.failedSale}</p>
      <div className="actions">
        <button
          className="quiet"
          onClick={() =>
            navigator.clipboard.writeText(JSON.stringify(quote, null, 2)).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? words.copied : words.copyProof}
        </button>
      </div>
    </div>
  );
}

function Sale({
  sale,
  view,
  cost,
  words,
  now,
}: {
  sale: SaleView;
  view: PlanView;
  cost: number;
  words: Words;
  now: number;
}) {
  const sold = sale.dollars !== null;
  const back = unsold(sale);
  const landed = sale.stage === "landed";
  const said = sale.code ? (words.errors[sale.code] ?? sale.code) : "";
  const minutes = sale.way ? Math.floor((now - sale.way.at) / 60_000) : 0;
  const soFar =
    sale.way && minutes > 0 ? words.soFar(minutes, Math.round(sale.way.seconds / 60)) : "";
  const waiting =
    sale.stage === "ask"
      ? ""
      : view.wallet
        ? said || (sale.unseen ? words.looking : words.onItsWay) + soFar
        : said;
  const steps = [
    {
      name: sale.manual ? words.byHand : words.steps.crossed,
      done: true,
      note: `${formatPrice(sale.price)} · ${time(sale.firedAt)}`,
    },
    {
      name: words.steps.sold,
      done: sold,
      note: sold ? `${formatZec(Number(sale.zec))} ZEC` : waiting,
    },
    {
      name: view.practice ? words.steps.practiceLanded : words.steps.landed,
      done: landed,
      note:
        landed && sale.landedAt
          ? words.seconds(Math.round((sale.landedAt - sale.firedAt) / 1000))
          : sold
            ? said
            : "",
    },
  ];
  return (
    <div className="sale" data-stage={sale.stage} data-back={back || undefined}>
      <strong className="sale-money">
        {sold || back ? "" : "≈ "}
        {back ? formatZec(Number(sale.zec)) : formatMoney(worth(sale, cost))}{" "}
        <small>{back ? "ZEC" : view.plan.into}</small>
      </strong>
      <ol>
        {steps.map((step) => (
          <li
            key={step.name}
            data-done={step.done || undefined}
            data-now={(!step.done && step.note !== "") || undefined}
          >
            <b>{step.name}</b>
            <span>{step.note}</span>
          </li>
        ))}
      </ol>
      {sale.tx && (
        <p className="proof">
          <a href={`https://bscscan.com/tx/${sale.tx}`} target="_blank" rel="noreferrer">
            {words.verify}
          </a>
          {sale.block !== null && (
            <span>{words.confirmed(sale.block.toLocaleString("en-US"))}</span>
          )}
        </p>
      )}
    </div>
  );
}
