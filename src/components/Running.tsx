"use client";

import { useState } from "react";
import { zcashUri } from "@/lib/address";
import { WATCH_RULES } from "@/lib/engine";
import { hasNoir, noirPay } from "@/lib/noir";
import type { MarketView, PlanView, SaleView } from "@/lib/view";
import { QrCode } from "./QrCode";
import { formatMoney, formatPrice, formatZec, type Words } from "@/lib/words";

const time = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

const HOLD_S = WATCH_RULES.holdMs / 1000;
const open = (sale: SaleView) => sale.stage !== "landed" && sale.stage !== "review";

/** What an armed plan is doing now, and the proof of what it did. */
export function Running({
  view,
  link,
  market,
  words,
  error,
  onStop,
  onDrill,
  onNew,
}: {
  view: PlanView;
  /** Opens this plan in another browser. Whoever holds it can stop the plan, and nothing more. */
  link: string;
  market: MarketView | null;
  words: Words;
  error: string | null;
  onStop: () => void;
  onDrill: () => void;
  onNew: () => void;
}) {
  const late = view.life === "returning" && view.code === "late_deposit";
  const over = view.life === "done" || view.life === "review" || late;
  const [kept, setKept] = useState(false);
  return (
    <div className="running">
      <div className="running-state">
        <p className="state" data-life={view.life}>
          <span className="lamp" aria-hidden="true" />
          <b>{words.running[view.life]}</b>
          <span>{view.practice ? words.running.practice : words.running.live}</span>
          {view.life === "watching" && view.crossedAt !== null && !view.sales.some(open) && (
            <span className="checking">
              {words.checking(Math.round((view.priceAt - view.crossedAt) / 1000), HOLD_S)}
            </span>
          )}
          {view.drill && <span className="made-up">{words.madeUp}</span>}
          {view.life === "watching" && !view.drill && market && (
            <span>
              {market.price === null ? words.noPrice : words.sources(market.sources.length)}
            </span>
          )}
        </p>
        {late && <p className="hint">{words.late}</p>}
        {!view.practice && !over && (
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
        {view.life === "review" && (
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
            <button className="solid" onClick={onNew}>
              {words.newPlan}
            </button>
          ) : (
            view.life !== "returning" && (
              <>
                {view.practice && view.life === "watching" && !view.drill && (
                  <button className="solid" onClick={onDrill}>
                    {view.plan.exits.some((exit) => exit.side === "fall") ? words.drop : words.lift}
                  </button>
                )}
                <button className="quiet" onClick={onStop}>
                  {view.practice || view.life === "signing" ? words.stop : words.stopLive}
                </button>
              </>
            )
          )}
        </div>
      </div>
      {view.life === "funding" && view.deposit && <Deposit view={view} words={words} />}
      {view.sales.length > 0 && (
        <ol className="sales">
          {view.sales.map((sale) => (
            <Sale key={sale.exit} sale={sale} view={view} words={words} />
          ))}
        </ol>
      )}
    </div>
  );
}

function Sale({ sale, view, words }: { sale: SaleView; view: PlanView; words: Words }) {
  const sold = sale.dollars !== null;
  const landed = sale.stage === "landed";
  const steps = [
    {
      name: words.steps.crossed,
      done: true,
      note: `${formatPrice(sale.price)} · ${time(sale.firedAt)}`,
    },
    {
      name: words.steps.sold,
      done: sold,
      note: sold ? `${formatZec(Number(sale.zec))} ZEC` : (sale.code ?? ""),
    },
    {
      name: view.practice ? words.steps.practiceLanded : words.steps.landed,
      done: landed,
      note:
        landed && sale.landedAt
          ? words.seconds(Math.round((sale.landedAt - sale.firedAt) / 1000))
          : sold
            ? (sale.code ?? "")
            : "",
    },
  ];
  return (
    <li className="sale" data-stage={sale.stage}>
      <strong className="sale-money">
        {sale.dollars ? formatMoney(Number(sale.dollars)) : "…"} <small>{view.plan.into}</small>
      </strong>
      <ol>
        {steps.map((step) => (
          <li key={step.name} data-done={step.done || undefined}>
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
    </li>
  );
}

function Deposit({ view, words }: { view: PlanView; words: Words }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = String(view.plan.amount ?? "");
  const address = view.deposit?.address ?? "";
  return (
    <div className="deposit">
      <QrCode text={zcashUri(address, amount)} label={words.scan} />
      <div className="deposit-body">
        <p>
          <b>{words.deposit}</b> {words.depositBody(formatZec(view.plan.amount ?? 0))}
        </p>
        <code>{address}</code>
        <div className="actions">
          <button
            className="quiet"
            onClick={() =>
              navigator.clipboard.writeText(address).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {copied ? words.copied : words.copy}
          </button>
          <a className="quiet" href={zcashUri(address, amount)}>
            {words.openWallet}
          </a>
          {hasNoir() && (
            <button
              className="solid"
              onClick={() =>
                noirPay(address, amount).catch(() => setError(words.errors.wallet_cancelled))
              }
            >
              {words.pay}
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p className="hint">{words.risk}</p>
      </div>
    </div>
  );
}
