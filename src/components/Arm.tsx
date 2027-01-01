"use client";

import { useEffect, useState, type FormEvent } from "react";
import { shorten } from "@/lib/address";
import { chime } from "@/lib/chime";
import { api, type Prepared } from "@/lib/client";
import { localDesk, localKeeper, serverKeeper, type Keeper } from "@/lib/keeper";
import { hasNoir, hasNoirDollars, noirAddress, noirDollars, noirKnown, noirMost } from "@/lib/noir";
import { createPasskey, hasPasskeys } from "@/lib/passkey";
import { addressProblem, whole, type Plan } from "@/lib/plan";
import { Refusal } from "@/lib/refusal";
import { traces, type PlanView } from "@/lib/view";
import { formatZec, type Words } from "@/lib/words";
import { Problem } from "./Bits";
import { Rules, Sign } from "./Sign";

/** Every further payment of a plan costs the wallet's fee again. */
const STEP_FEE = 0.0002;

/**
 * Real ZEC. Either it stays in the owner's wallet and the owner approves the sale, or the watcher may
 * sell on its own. Then the page shows the two addresses, exactly what is being signed, in our words
 * and in NEAR's, and only after that asks for the key.
 */
export function Arm({
  plan,
  live,
  words,
  onAmount,
  onArmed,
  onBack,
}: {
  plan: Plan;
  /** Whether this server can sell on its own. */
  live: boolean;
  words: Words;
  /** Puts another amount into the sentence. */
  onAmount: (zec: number) => void;
  onArmed: (keeper: Keeper, view: PlanView) => void;
  onBack: () => void;
}) {
  const [address, setAddress] = useState(plan.address ?? "");
  const [returnTo, setReturnTo] = useState("");
  const [by, setBy] = useState<"wallet" | "watcher">(live ? "watcher" : "wallet");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; at?: "to" | "home" } | null>(null);

  const seen = traces(plan, null, [], 0, true);
  const fail = (code: string) =>
    setError({
      text: words.errors[code] ?? words.errors.other,
      at: /^(?:no_)?address/.test(code) ? "to" : /^return_/.test(code) ? "home" : undefined,
    });

  /** The most NoirWallet can send. Whoever holds 12 ZEC cannot sell 12: the wallet's fee is missing. */
  const [most, setMost] = useState<number | null>(null);
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    // Silent: only a wallet that is open and knows this site answers.
    void noirKnown().then(async (found) => {
      if (gone || !found) return;
      setHome(found);
      setReturnTo((typed) => typed || found);
      const room = await noirMost();
      if (!gone) setMost(room);
    });
    return () => {
      gone = true;
    };
  }, []);
  // The watcher needs all of it in one deposit. The wallet pays for each sale when it comes.
  const needs = by === "watcher" ? (plan.amount ?? 0) : seen.zec;
  const payments = by === "watcher" ? 1 : seen.payments;
  const room = most === null ? null : whole(Math.max(0, most - (payments - 1) * STEP_FEE));
  const short = room !== null && needs > room;
  const fits = short ? whole(((plan.amount ?? 0) * room) / needs) : 0;

  const fromNoir = (ask: () => Promise<void>) => {
    setError(null);
    ask().catch(() => fail("wallet_cancelled"));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const to = address.trim();
    const home = returnTo.trim();
    const problem = await addressProblem(to || null, home);
    if (problem) return fail(problem);
    if (by === "wallet") {
      setBusy(true);
      // The tab may be in the background when the price crosses.
      if ("Notification" in window && Notification.permission === "default")
        void Notification.requestPermission();
      // Safari clears the storage of sites left alone for a week. A plan has to outlast that.
      void navigator.storage?.persist?.();
      try {
        const view = await localDesk().hold({ ...plan, address: to }, home);
        // The same sound that will call them, so they know it and hear whether it is loud enough.
        chime();
        onArmed(localKeeper(), view);
      } catch (problem) {
        fail(problem instanceof Refusal ? problem.code : "other");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!hasPasskeys()) return setError({ text: words.unsupported });
    setBusy(true);
    try {
      setPrepared(await api.prepare({ ...plan, address: to }, home, await createPasskey()));
    } catch (problem) {
      fail(problem instanceof Refusal ? problem.code : "passkey_cancelled");
    } finally {
      setBusy(false);
    }
  }

  const target = address.trim().length === 42 ? shorten(address.trim()) : "0x…";
  const rules = <Rules plan={plan} target={target} words={words} />;

  if (prepared)
    return (
      <Sign
        prepared={prepared}
        rules={rules}
        words={words}
        onSigned={(ticket, view) => onArmed(serverKeeper(ticket), view)}
        onBack={onBack}
      />
    );

  return (
    <form className="arm" onSubmit={submit}>
      <div className="arm-fields">
        {live && (
          <fieldset className="who">
            <legend>{words.who}</legend>
            {(["watcher", "wallet"] as const).map((one) => {
              const [name, note] = one === "watcher" ? words.byWatcher : words.byWallet;
              return (
                <label key={one} data-on={by === one || undefined}>
                  <input type="radio" name="who" checked={by === one} onChange={() => setBy(one)} />
                  <b>{name}</b>
                  <span>{note}</span>
                </label>
              );
            })}
          </fieldset>
        )}
        <Field
          name={words.address}
          value={address}
          hint={words.addressHint}
          error={error?.at === "to" ? error.text : null}
          onChange={setAddress}
        />
        <Field
          name={by === "wallet" ? words.refundTo : words.returnTo}
          value={returnTo}
          hint={words.returnHint}
          error={error?.at === "home" ? error.text : null}
          onChange={setReturnTo}
        />
        {hasNoir() && (
          <div className="from-noir">
            {(!returnTo || returnTo !== home) && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  fromNoir(async () => {
                    const found = await noirAddress();
                    setHome(found);
                    setReturnTo(found);
                    setMost(await noirMost());
                  })
                }
              >
                {words.homeFromNoir}
              </button>
            )}
            {hasNoirDollars() && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  fromNoir(async () => {
                    const found = await noirDollars();
                    if (found) setAddress(found);
                  })
                }
              >
                {words.dollarsFromNoir}
              </button>
            )}
          </div>
        )}
        {short && (
          <p className="hint" role="status">
            {words.walletHolds(formatZec(room), formatZec(needs))}{" "}
            {fits > 0 && (
              <button type="button" className="link" onClick={() => onAmount(fits)}>
                {words.useAmount(formatZec(fits))}
              </button>
            )}
          </p>
        )}
      </div>
      <div className="arm-rules">
        {by === "wallet" ? (
          <>
            <p>{words.walletRules}</p>
            <ol className="track">
              {words
                .walletSteps(formatZec(seen.zec), seen.payments, plan.into, target)
                .map((step) => (
                  <li key={step}>{step}</li>
                ))}
            </ol>
            <p className="hint">{words.walletRisk}</p>
          </>
        ) : (
          <>
            <p>{words.rules}</p>
            {rules}
          </>
        )}
        <Problem>{error && !error.at ? error.text : null}</Problem>
        <div className="actions">
          <button type="button" className="quiet" onClick={onBack} disabled={busy}>
            {words.back}
          </button>
          <button className="solid" disabled={busy}>
            {by === "wallet" ? words.arm : busy ? words.signing : words.next}
          </button>
        </div>
      </div>
    </form>
  );
}

/** An address, with what is wrong with it right below. */
function Field({
  name,
  value,
  hint,
  error,
  onChange,
}: {
  name: string;
  value: string;
  hint: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <label>
        <span>{name}</span>
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={hint}
          aria-invalid={error !== null || undefined}
          spellCheck={false}
          autoComplete="off"
          required
        />
      </label>
      <Problem>{error}</Problem>
    </>
  );
}
