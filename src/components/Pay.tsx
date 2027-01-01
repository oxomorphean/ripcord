"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { zcashUri } from "@/lib/address";
import { Declined, hasNoir, noirLost, noirMost, noirPay, noirShield } from "@/lib/noir";
import { Refusal } from "@/lib/refusal";
import { whole } from "@/lib/plan";
import type { PlanView, SaleView } from "@/lib/view";
import { formatMoney, type Words } from "@/lib/words";
import { Copy, Problem } from "./Bits";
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
  /** The wallet cannot send all of it, so a smaller sale takes its place. */
  less(zec: string): Promise<PlanView>;
}

/** Why the wallet sent nothing, as one of our own codes. */
const refusal = ({ why }: Declined) =>
  ({
    said_no: "wallet_cancelled",
    no_wallet: "wallet_cancelled",
    late: "wallet_late",
    short: "wallet_short",
    busy: "wallet_busy",
  })[why];

/** What a payment leaves over can be spent again after three blocks. */
const CHANGE_MS = 5 * 60_000;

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
  const panel = useRef<HTMLDivElement>(null);
  // On a low window the code would be cut in half, and no camera reads half a code.
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="deposit" ref={panel}>
      <QrCode text={zcashUri(address, zec)} label={words.scan} />
      <div className="deposit-body">
        <p>{title}</p>
        <p className="pay-to">
          <code>{address}</code> <Copy text={address} name={words.copy} words={words} />{" "}
          <a className="link open-wallet" href={zcashUri(address, zec)}>
            {words.openWallet}
          </a>
        </p>
        {buttons && <div className="actions">{buttons}</div>}
        {children}
      </div>
    </div>
  );
}

/** The address that the wallet was asked to pay, so that a page opened again does not ask twice. */
const FUNDED = "ripcord.funded";

/** Funds an agent plan before it starts watching. */
export function Deposit({ view, words }: { view: PlanView; words: Words }) {
  const address = view.deposit?.address ?? "";
  const [asked] = useState(() => localStorage.getItem(FUNDED) === address);
  const [error, setError] = useState<string | null>(asked ? words.checkWallet : null);
  const [paying, setPaying] = useState(false);
  const all = view.plan.amount ?? 0;
  const rest = Number((all - Number(view.zec)).toFixed(8));
  const zec = String(rest);
  return (
    <PayPanel
      address={address}
      zec={zec}
      words={words}
      title={
        <>
          <b>{rest < all ? words.depositRest : words.deposit}</b> {words.depositBody(zec)}
        </>
      }
      buttons={
        hasNoir() && (
          <button
            className={asked ? "quiet" : "solid"}
            disabled={paying}
            onClick={() => {
              setPaying(true);
              setError(null);
              const before = localStorage.getItem(FUNDED) === address;
              localStorage.setItem(FUNDED, address);
              // Stays off once paid: a second click would send the ZEC twice.
              noirPay(address, zec).catch((problem) => {
                setPaying(false);
                // A "no" to this window says nothing about the payment asked for before it.
                if (before || !(problem instanceof Declined)) return setError(words.checkWallet);
                localStorage.removeItem(FUNDED);
                setError(words.errors[refusal(problem)]);
              });
            }}
          >
            {paying ? words.onItsWay : words.pay}
          </button>
        )
      }
    >
      <Problem>{error}</Problem>
      {rest < all && <p className="hint">{words.partCame(view.zec, String(all))}</p>}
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
  /** The most the wallet can send, once it turned out to be less than the sale. */
  const [most, setMost] = useState<string | null>(null);

  const run = useCallback(
    async (withNoir: boolean, byItself = false) => {
      opened.current = true;
      setBusy(true);
      setError(null);
      setUnsure(false);
      setMost(null);
      try {
        if (withNoir && (await noirLost())) {
          // A reload also silences the bell, so it waits for a click: then somebody is here.
          if (byItself) throw new Refusal("wallet_updated");
          return location.reload();
        }
        // Another window may have moved on to the next sale, which has an amount of its own.
        const { sales } = await pay.offer();
        const asked = sales.find((x) => x.stage === "ask");
        setNow(Date.now());
        if (!withNoir || !asked?.offer) return;
        if (asked.exit !== sale.exit || asked.firedAt !== sale.firedAt) return;
        const { offer, zec: all, returned } = asked;
        await pay.walletOpen(true, byItself);
        let tx: string | null;
        try {
          tx = await noirPay(offer.address, all, returned > 0);
        } catch (problem) {
          // It may have sent the ZEC and failed after that. Only the owner can look.
          if (!(problem instanceof Declined)) return setUnsure(true);
          await pay.walletOpen(false);
          // Often it was not a no: the wallet's window said that the balance does not cover it.
          const back = returned > 0 ? await noirMost("transparent", offer.address) : 0;
          const zec = whole(Math.max(back ?? 0, (await noirMost("shielded", offer.address)) ?? 0));
          const part = zec > 0 && zec < Number(all);
          const fresh = sales.some((x) => x.way && Date.now() - x.way.at < CHANGE_MS);
          // Selling less would be for good, and the rest of it is only minutes away.
          if (fresh && (part || problem.why === "short")) throw new Refusal("wallet_change");
          if (part) setMost(String(zec));
          throw new Refusal(part ? "wallet_short" : refusal(problem));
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
    [pay, sale.exit, sale.firedAt, words],
  );
  /** Set by a click on "sell what is there"; the sale has to have become smaller before it is paid. */
  const [smaller, setSmaller] = useState<string | null>(null);
  useEffect(() => {
    if (smaller === null || Number(sale.zec) !== Number(smaller)) return;
    const timer = setTimeout(() => {
      setSmaller(null);
      void run(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [smaller, sale.zec, run]);

  useEffect(() => {
    // Never by itself after a payment that went missing: it may still turn up. Nor after a no.
    if (opened.current || sale.walletAsked || sale.code || !hasNoir()) return;
    // Behind other tabs it waits until its owner comes to look.
    const open = () => {
      if (!opened.current && document.visibilityState === "visible") void run(true, true);
    };
    const timer = setTimeout(open, 0);
    document.addEventListener("visibilitychange", open);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", open);
    };
  }, [run, sale.walletAsked, sale.code]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const { offer } = sale;
  const left = offer ? Math.round((offer.until - now) / 1000) : 0;
  const note = error ?? (unsure ? words.checkWallet : sale.code ? words.errors[sale.code] : null);
  const problem = <Problem>{note}</Problem>;
  const part = most && (
    <button
      className="solid"
      disabled={busy || smaller !== null}
      onClick={() => {
        setSmaller(most);
        void pay.less(most).catch(() => {
          setSmaller(null);
          setError(words.errors.other);
        });
      }}
    >
      {words.sellPart(most)}
    </button>
  );
  const noir = hasNoir() && (
    <button className={most ? "quiet" : "solid"} disabled={busy} onClick={() => void run(true)}>
      {words.approveNoir}
    </button>
  );

  // Also offered once the address has gone stale: wallets take minutes, and it still works.
  const sent = (
    <button
      className="quiet"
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
            {part}
            {noir}
            {sent}
          </>
        }
      >
        {problem}
      </PayPanel>
    );
  return (
    <div className="approve">
      <div className="actions">
        {part}
        {noir}
        <button
          className={noir ? "quiet" : "solid"}
          disabled={busy}
          onClick={() => void run(false)}
        >
          {offer ? words.again : noir ? words.approveOther : words.approve}
        </button>
        {offer && sent}
      </div>
      {problem}
    </div>
  );
}

/** ZEC that NEAR sent back lies in the open. NoirWallet can shield all of it with one yes. */
export function Shield({ words }: { words: Words }) {
  const [state, setState] = useState<"idle" | "asked" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  if (!hasNoir()) return null;
  if (state === "done") return <span className="hint">{words.shielded}</span>;
  return (
    <>
      <button
        className="quiet"
        disabled={state === "asked"}
        onClick={() => {
          setState("asked");
          setError(null);
          noirShield().then(
            () => setState("done"),
            (problem) => {
              setState("idle");
              const known = problem instanceof Declined;
              setError(known ? words.errors[refusal(problem)] : words.lookInNoir);
            },
          );
        }}
      >
        {words.shield}
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
