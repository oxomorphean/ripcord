"use client";

import { unsold, worth, type PlanView, type SaleView } from "@/lib/view";
import { formatMoney, formatPrice, formatZec, type Words } from "@/lib/words";
import { Copy } from "./Bits";
import { Shield, type PayDesk } from "./Pay";

const time = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** One sale, from the broken level to the dollars. */
export function Sale({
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
      <ol className="track">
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
      {sold && !back && (
        <p className="proof">
          <span>
            {words.ifHeld(
              `${formatMoney(Number(sale.zec) * view.price)} ${view.plan.into}`,
              formatPrice(view.price),
            )}
          </span>
        </p>
      )}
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

/** What its owner can do about a sale that went wrong. */
export function Mishap({
  sale,
  view,
  again,
  words,
  pay,
}: {
  sale: SaleView;
  view: PlanView;
  /** Whether ZEC that came back may still be sold. */
  again: boolean;
  words: Words;
  pay: PayDesk;
}) {
  return (
    <>
      {sale.unseen && (
        <button className="link" onClick={() => void pay.unpaid(sale.unseen!).catch(() => {})}>
          {words.notSent}
        </button>
      )}
      {view.wallet && sale.code === "refunded" && (
        <div className="approve">
          <p className="error">{words.refundedSale}</p>
          <div className="actions">
            {again && (
              <button className="solid" onClick={() => void pay.again().catch(() => {})}>
                {words.sellAgain}
              </button>
            )}
            <Shield words={words} />
          </div>
        </div>
      )}
      {/* NEAR keeps a swap that failed. What can be shown for it is the quote that NEAR signed. */}
      {sale.proof && (
        <div className="approve">
          <p className="error">{words.failedSale}</p>
          <div className="actions">
            <Copy
              text={JSON.stringify(sale.proof, null, 2)}
              name={words.copyProof}
              words={words}
              look="quiet"
            />
          </div>
        </div>
      )}
    </>
  );
}
