"use client";

import { useState, type FormEvent } from "react";
import { checkEvm, checkZcash, shorten } from "@/lib/address";
import { api, CallError, type Prepared, type Ticket } from "@/lib/client";
import { hasNoir, noirAddress } from "@/lib/noir";
import { createPasskey, hasPasskeys, signIntent } from "@/lib/passkey";
import { DOLLARS, type Plan } from "@/lib/plan";
import type { PlanView } from "@/lib/view";
import { formatZec, type Words } from "@/lib/words";

const CONTRACTS = Object.values(DOLLARS).map((dollar) => dollar.contract);

/**
 * Real ZEC. Either it stays in the owner's wallet and the owner approves the sale, or the watcher may
 * sell on its own: then the page shows the two addresses, then exactly what is being signed, in our words and in NEAR's, then asks for
 * the key.
 */
export function Arm({
  plan,
  live,
  words,
  onArmed,
  onBack,
}: {
  plan: Plan;
  /** Whether this server can sell on its own. */
  live: boolean;
  words: Words;
  onArmed: (ticket: Ticket, view: PlanView) => void;
  onBack: () => void;
}) {
  const [address, setAddress] = useState(plan.address ?? "");
  const [returnTo, setReturnTo] = useState("");
  const [by, setBy] = useState<"wallet" | "watcher">(live ? "watcher" : "wallet");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const until = new Date();
  until.setDate(until.getDate() + plan.days);
  const fail = (code: string) => setError(words.errors[code] ?? words.errors.other);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const to = address.trim();
    const home = returnTo.trim();
    const checked = checkEvm(to, CONTRACTS);
    if (checked !== "ok") return fail(`address_${checked}`);
    const kind = await checkZcash(home);
    if (kind !== "transparent") return fail(kind ? "return_shielded" : "return_invalid");
    if (by === "wallet") {
      setBusy(true);
      // The tab may be in the background when the price crosses.
      if ("Notification" in window && Notification.permission === "default")
        void Notification.requestPermission();
      try {
        const held = await api.hold({ ...plan, address: to }, home);
        onArmed({ id: held.view.id, token: held.token }, held.view);
      } catch (problem) {
        fail(problem instanceof CallError ? problem.code : "other");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!hasPasskeys()) return setError(words.unsupported);
    setBusy(true);
    try {
      setPrepared(await api.prepare({ ...plan, address: to }, home, await createPasskey()));
    } catch (problem) {
      fail(problem instanceof CallError ? problem.code : "passkey_cancelled");
    } finally {
      setBusy(false);
    }
  }

  async function sign() {
    if (!prepared) return;
    setError(null);
    setBusy(true);
    try {
      const ticket = { id: prepared.view.id, token: prepared.token };
      const signed = await signIntent(prepared.intent.intent);
      onArmed(ticket, await api.sign(ticket, signed));
    } catch (problem) {
      fail(problem instanceof CallError ? problem.code : "passkey_cancelled");
    } finally {
      setBusy(false);
    }
  }

  const target = address.trim().length === 42 ? shorten(address.trim()) : "0x…";
  const rules = (
    <ul>
      <li>{words.ruleSell(formatZec(plan.amount ?? 0), plan.into)}</li>
      <li>{words.rulePay(target)}</li>
      <li>{words.ruleReturn}</li>
      <li>
        {words.ruleUntil(
          until.toLocaleDateString("en-GB", { day: "numeric", month: "numeric", year: "numeric" }),
        )}
      </li>
    </ul>
  );

  if (prepared)
    return (
      <div className="arm">
        <div className="arm-rules">
          <p>{words.rules}</p>
          {rules}
        </div>
        <div className="arm-rules">
          {prepared.summary && (
            <figure>
              <figcaption>{words.nearSays}</figcaption>
              <blockquote lang="en">{prepared.summary}</blockquote>
            </figure>
          )}
          {prepared.terms.length > 0 && (
            <p className="terms">
              {prepared.terms.map(({ name, url }) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  {name}
                </a>
              ))}
            </p>
          )}
          <label className="accept">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>
              {words.risk} <b>{words.accept}</b>
            </span>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" className="quiet" onClick={onBack} disabled={busy}>
              {words.back}
            </button>
            <button className="solid" onClick={() => void sign()} disabled={busy || !accepted}>
              {busy ? words.signing : words.sign}
            </button>
          </div>
        </div>
      </div>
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
        <label>
          <span>{words.address}</span>
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={words.addressHint}
            spellCheck={false}
            autoComplete="off"
            required
          />
        </label>
        <label>
          <span>{by === "wallet" ? words.refundTo : words.returnTo}</span>
          <input
            value={returnTo}
            onChange={(event) => setReturnTo(event.target.value)}
            placeholder={words.returnHint}
            spellCheck={false}
            autoComplete="off"
            required
          />
        </label>
        {hasNoir() && (
          <button
            type="button"
            className="link"
            onClick={() =>
              noirAddress()
                .then(setReturnTo)
                .catch(() => fail("wallet_cancelled"))
            }
          >
            {words.fromNoir}
          </button>
        )}
      </div>
      <div className="arm-rules">
        {by === "wallet" ? (
          <>
            <p>{words.walletRules}</p>
            <ul>
              {words.walletSteps(formatZec(plan.amount ?? 0), plan.into, target).map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
            <p className="hint">{words.walletRisk}</p>
          </>
        ) : (
          <>
            <p>{words.rules}</p>
            {rules}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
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
