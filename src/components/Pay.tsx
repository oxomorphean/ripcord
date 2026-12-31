"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { zcashUri } from "@/lib/address";
import { CallError } from "@/lib/client";
import { hasNoir, noirPay } from "@/lib/noir";
import type { PlanView, SaleView } from "@/lib/view";
import { formatMoney, formatZec, type Words } from "@/lib/words";
import { QrCode } from "./QrCode";

/** An address to pay, as a code to scan, text to copy and a link to open. */
function PayPanel({
  address,
  zec,
  words,
  title,
  buttons,
  children,
}: {
  address: string;
  zec: string;
  words: Words;
  title: ReactNode;
  buttons?: ReactNode;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="deposit">
      <QrCode text={zcashUri(address, zec)} label={words.scan} />
      <div className="deposit-body">
        <p>{title}</p>
        <code>{address}</code>
        <div className="actions">
          {buttons}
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
          <a className="quiet" href={zcashUri(address, zec)}>
            {words.openWallet}
          </a>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Funds an agent plan before it starts watching. */
export function Deposit({ view, words }: { view: PlanView; words: Words }) {
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const zec = String(view.plan.amount ?? "");
  const address = view.deposit?.address ?? "";
  return (
    <PayPanel
      address={address}
      zec={zec}
      words={words}
      title={
        <>
          <b>{words.deposit}</b> {words.depositBody(formatZec(Number(zec)))}
        </>
      }
      buttons={
        hasNoir() && (
          <button
            className="solid"
            disabled={paying}
            onClick={() => {
              setPaying(true);
              setError(null);
              // Stays off once paid: a second click would send the ZEC twice.
              noirPay(address, zec).catch(() => {
                setPaying(false);
                setError(words.errors.wallet_cancelled);
              });
            }}
          >
            {paying ? words.onItsWay : words.pay}
          </button>
        )
      }
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="hint">{words.risk}</p>
    </PayPanel>
  );
}

/**
 * A wallet plan whose level broke. NoirWallet opens by itself with the sale filled in, and its own
 * window is where the owner says yes. Any other wallet can pay the same one-time address.
 */
export function Approve({
  sale,
  view,
  words,
  onOffer,
  onPaid,
}: {
  sale: SaleView;
  view: PlanView;
  words: Words;
  onOffer: () => Promise<PlanView>;
  onPaid: (tx: string | null) => Promise<PlanView>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const opened = useRef(false);
  /** Set once the wallet has paid. From then on this card only reports, and never pays again. */
  const sent = useRef<string | null>(null);

  const run = useCallback(
    async (withNoir: boolean) => {
      setBusy(true);
      setError(null);
      try {
        if (sent.current) {
          await onPaid(sent.current);
          return;
        }
        const next = await onOffer();
        const offer = next.sales.find((x) => x.stage === "ask")?.offer;
        setNow(Date.now());
        if (!withNoir || !offer) return;
        sent.current = await noirPay(offer.address, sale.zec);
        await onPaid(sent.current);
      } catch (problem) {
        const code = sent.current
          ? "sent_untold"
          : problem instanceof CallError
            ? problem.code
            : "wallet_cancelled";
        setError(words.errors[code] ?? words.errors.other);
      } finally {
        setBusy(false);
      }
    },
    [onOffer, onPaid, sale.zec, words],
  );

  useEffect(() => {
    if (opened.current || !hasNoir() || document.visibilityState !== "visible") return;
    opened.current = true;
    const timer = setTimeout(() => void run(true), 0);
    return () => clearTimeout(timer);
  }, [run]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  // The watcher also finds the payment by itself, so this only makes it quicker.
  const untold = error !== null && error === words.errors.sent_untold;
  useEffect(() => {
    if (!untold || busy) return;
    const timer = setTimeout(() => void run(true), 3_000);
    return () => clearTimeout(timer);
  }, [untold, busy, run]);

  const { offer } = sale;
  const left = offer ? Math.round((offer.until - now) / 1000) : 0;
  const note = error ?? (sale.code ? words.errors[sale.code] : null);
  const problem = note && (
    <p className="error" role="alert">
      {note}
    </p>
  );
  const noir = hasNoir() && (
    <button className="solid" disabled={busy} onClick={() => void run(true)}>
      {words.approveNoir}
    </button>
  );

  if (untold) return <div className="approve">{problem}</div>;
  if (offer && left > 0)
    return (
      <PayPanel
        address={offer.address}
        zec={sale.zec}
        words={words}
        title={
          <>
            <b>{words.send(formatZec(Number(sale.zec)))}</b>
            <span className="pay-facts">
              <span>{words.atLeast(formatMoney(Number(offer.least)), view.plan.into)}</span>
              <span>{words.minutes(Math.max(1, Math.round(offer.seconds / 60)))}</span>
              <span>{words.fresh(left)}</span>
            </span>
          </>
        }
        buttons={
          <>
            {noir}
            <button
              className={noir ? "quiet" : "solid"}
              disabled={busy}
              onClick={() => void onPaid(null).catch(() => setError(words.errors.nothing_to_pay))}
            >
              {words.sent}
            </button>
          </>
        }
      >
        {problem}
      </PayPanel>
    );
  return (
    <div className="approve">
      <div className="actions">
        {noir}
        <button
          className={noir ? "quiet" : "solid"}
          disabled={busy}
          onClick={() => void run(false)}
        >
          {offer ? words.again : noir ? words.approveOther : words.approve}
        </button>
      </div>
      {problem}
    </div>
  );
}
