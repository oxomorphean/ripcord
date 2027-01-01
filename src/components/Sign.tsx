"use client";

import { useState, type ReactNode } from "react";
import { api, type Prepared, type Ticket } from "@/lib/client";
import { signIntent } from "@/lib/passkey";
import type { Plan } from "@/lib/plan";
import { Refusal } from "@/lib/refusal";
import type { PlanView } from "@/lib/view";
import { formatZec, type Words } from "@/lib/words";
import { Problem } from "./Bits";

/** All that the watcher will be able to do with the ZEC, in our words. */
export function Rules({ plan, target, words }: { plan: Plan; target: string; words: Words }) {
  const until = new Date();
  until.setDate(until.getDate() + plan.days);
  return (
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
}

/** Exactly what is being signed, in our words and in NEAR's. Only after that it asks for the key. */
export function Sign({
  prepared,
  rules,
  words,
  onSigned,
  onBack,
}: {
  prepared: Prepared;
  rules: ReactNode;
  words: Words;
  onSigned: (ticket: Ticket, view: PlanView) => void;
  onBack: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sign() {
    setError(null);
    setBusy(true);
    try {
      const ticket = { id: prepared.view.id, token: prepared.token };
      onSigned(ticket, await api.sign(ticket, await signIntent(prepared.intent.intent)));
    } catch (problem) {
      const code = problem instanceof Refusal ? problem.code : "passkey_cancelled";
      setError(words.errors[code] ?? words.errors.other);
    } finally {
      setBusy(false);
    }
  }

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
        <Problem>{error}</Problem>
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
}
