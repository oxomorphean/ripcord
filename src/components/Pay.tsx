"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { zcashUri } from "@/lib/address";
import { Declined, hasNoir, noirPay } from "@/lib/noir";
import { Refusal } from "@/lib/refusal";
import type { PlanView, SaleView } from "@/lib/view";
import { formatMoney, type Words } from "@/lib/words";
import { QrCode } from "./QrCode";

/** The steps of a sale from the wallet. Each is written down before the next one starts. */
export interface PayDesk {
  offer(): Promise<PlanView>;
  /** A wallet window opens or was turned down. By itself it opens only once per sale. */
  walletOpen(open: boolean, byItself?: boolean): Promise<PlanView>;
  /** The address is the one that was on screen, also when a newer one exists by now. */
  paid(address: string, tx: string | null): Promise<PlanView>;
  /** "I have sent it" was a mistake. */
  unpaid(address: string): Promise<PlanView>;
  /** NEAR sent the ZEC back, and it is to be sold after all. */
  again(): Promise<PlanView>;
}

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
          <b>{words.deposit}</b> {words.depositBody(zec)}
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
              noirPay(address, zec).catch((problem) => {
                setPaying(false);
                const nothing = problem instanceof Declined;
                setError(nothing ? words.errors.wallet_cancelled : words.checkWallet);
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
  pay,
}: {
  sale: SaleView;
  view: PlanView;
  words: Words;
  pay: PayDesk;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const opened = useRef(false);
  // Read when the card appears: a window left open before a reload may still be waiting for a yes.
  const [unsure, setUnsure] = useState(sale.walletOpen);

  const run = useCallback(
    async (withNoir: boolean, byItself = false) => {
      setBusy(true);
      setError(null);
      setUnsure(false);
      try {
        const offer = (await pay.offer()).sales.find((x) => x.stage === "ask")?.offer;
        setNow(Date.now());
        if (!withNoir || !offer) return;
        await pay.walletOpen(true, byItself);
        let tx: string | null;
        try {
          tx = await noirPay(offer.address, sale.zec);
        } catch (problem) {
          // It may have sent the ZEC and failed after that. Only the owner can look.
          if (!(problem instanceof Declined)) return setUnsure(true);
          await pay.walletOpen(false);
          throw new Refusal("wallet_cancelled");
        }
        await pay.paid(offer.address, tx);
      } catch (problem) {
        const code = problem instanceof Refusal ? problem.code : "other";
        if (code === "wallet_open") return setUnsure(true);
        setError(words.errors[code] ?? words.errors.other);
      } finally {
        setBusy(false);
      }
    },
    [pay, sale.zec, words],
  );

  useEffect(() => {
    // Never by itself after a payment that went missing: it may still turn up.
    if (opened.current || sale.walletOpen || sale.code || !hasNoir()) return;
    if (document.visibilityState !== "visible") return;
    opened.current = true;
    const timer = setTimeout(() => void run(true, true), 0);
    return () => clearTimeout(timer);
  }, [run, sale.walletOpen, sale.code]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const { offer } = sale;
  const left = offer ? Math.round((offer.until - now) / 1000) : 0;
  const note = error ?? (unsure ? words.checkWallet : sale.code ? words.errors[sale.code] : null);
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

  // Also offered once the address has gone stale: wallets take minutes, and it still works.
  const sent = (quiet: boolean) => (
    <button
      className={quiet ? "quiet" : "solid"}
      disabled={busy}
      onClick={() =>
        void pay.paid(offer!.address, null).catch(() => setError(words.errors.nothing_to_pay))
      }
    >
      {words.sent}
    </button>
  );

  if (offer && left > 0)
    return (
      <PayPanel
        address={offer.address}
        zec={sale.zec}
        words={words}
        title={
          <>
            {/* Never rounded: whoever types it by hand and sends less gets a refund, not a sale. */}
            <b>{words.send(sale.zec)}</b>
            <span className="pay-facts">
              <span>{words.atLeast(formatMoney(Number(offer.least)), view.plan.into)}</span>
              <span>{words.minutes(Math.max(1, Math.round(offer.seconds / 60)))}</span>
              <span>{words.fresh(left)}</span>
              <span>{words.signedByNear}</span>
            </span>
          </>
        }
        buttons={
          <>
            {noir}
            {sent(Boolean(noir))}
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
        {offer && sent(true)}
      </div>
      {problem}
    </div>
  );
}
