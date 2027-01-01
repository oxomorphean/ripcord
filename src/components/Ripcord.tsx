"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { replayYear } from "@/lib/backtest";
import { USUAL } from "@/lib/client";
import { hardestSale } from "@/lib/engine";
import { localDesk, localKeeper, type Keeper } from "@/lib/keeper";
import { chartLevels, type ChartLevel } from "@/lib/levels";
import { hasNoir, noirAddress, noirMost } from "@/lib/noir";
import { problems, whole } from "@/lib/plan";
import { codeOf, Refusal } from "@/lib/refusal";
import { asDistances, rehearse } from "@/lib/rehearse";
import { means, readSentence, rewrite, withAmount, writeSentence } from "@/lib/sentence";
import { file, type Day, type Series } from "@/lib/series";
import { needsPage, traces, type PlanView } from "@/lib/view";
import { formatZec, WORDS, type Locale } from "@/lib/words";
import { Arm } from "./Arm";
import { useAwake } from "./Awake";
import { Days } from "./Days";
import { Header } from "./Header";
import { Outside, Redacted } from "./Outside";
import { PlanChart } from "./PlanChart";
import { Ready } from "./Ready";
import { RehearsalChart, type Played } from "./RehearsalChart";
import { Running } from "./Running";
import { SentenceInput } from "./SentenceInput";
import { useAlarm } from "./useAlarm";
import { useArmed } from "./useArmed";
import { useMarket } from "./useMarket";
import { useOpening } from "./useOpening";
import { usePeek } from "./usePeek";
import { useRoute } from "./useRoute";
import { Verdict } from "./Verdict";

const YEAR_HOURS = 365 * 24;
const DAY = 86_400_000;

type Mode =
  { at: "plan" } | { at: "arm" } | { at: "days" } | { at: "rehearsal"; day: Day; series: Series };

export function Ripcord({ initialLocale }: { initialLocale: Locale }) {
  const [locale, setLocale] = useState(initialLocale);
  const words = WORDS[locale];
  const [mode, setMode] = useState<Mode>({ at: "plan" });
  const [played, setPlayed] = useState<Played>("before");
  const [outside, setOutside] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { market, candles, price, blind } = useMarket();
  // A question cannot wait behind what everyone else sees.
  const armed = useArmed(useCallback(() => setOutside(false), []));
  const { view, keeper } = armed;
  const opening = useOpening(words.example, price !== null && !view);
  const { text, typing } = opening;
  const news = useAlarm(view, words);
  const awake = useAwake(view !== null && needsPage(view));

  const { plan, spans, asks } = useMemo(() => readSentence(text, price), [text, price]);
  const selling = plan.amount ? hardestSale(plan) : 0;
  const { cost, seconds, refused } = useRoute(selling, plan.into);
  const blockers = price === null ? [] : [...asks, ...problems(plan, price)];
  const [blocker] = blockers;

  const shown = view?.plan ?? plan;
  const at = view?.price ?? price;
  const levels = useMemo(
    () => (at === null ? [] : chartLevels(shown, view, at, cost, words)),
    [shown, at, view, cost, words],
  );
  const now = at === null ? 0 : traces(shown, null, [], 0, true).zec * at * (1 - cost / 100);
  // The newest candle stands for today, as rendering must not read the clock.
  const today = candles.at(-1)?.[0];
  const plannedEnd = today && plan.exits.length ? today + plan.days * DAY : null;
  const armedEnd = view?.life === "watching" && Number(view.left) > 0 ? view.expiresAt : null;
  const ends = view ? armedEnd : plannedEnd;

  const year = useMemo(() => candles.slice(-YEAR_HOURS), [candles]);
  const past = useMemo(
    () =>
      year.length && price !== null && plan.exits.length
        ? replayYear(asDistances(plan, price), year)
        : null,
    [year, plan, price],
  );

  // The watcher's ZEC is already where it is sold. From a wallet it has to cross the Zcash chain.
  const minutes = market?.live ? 0 : Math.ceil((seconds ?? USUAL.seconds) / 60);
  const run = useMemo(
    () =>
      mode.at === "rehearsal" && price !== null
        ? rehearse(asDistances(plan, price), mode.series, cost, minutes)
        : null,
    // The day is played with the plan as it stood when it was opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode],
  );

  const move = (level: ChartLevel, to: number) => {
    if (price === null) return;
    const span = spans.find((s) => s.kind === "level" && s.exit === level.index);
    if (!span) return opening.takeOver();
    const exit = plan.exits[level.index];
    const step = price > 500 ? 5 : 1;
    const value =
      exit.level.unit === "percent"
        ? Math.max(0.5, Math.round(Math.abs(to / price - 1) * 200) / 2)
        : Math.round(to / step) * step;
    opening.write(rewrite(text, span, value));
  };

  // Whatever was pressed is gone by then, and a screen reader would be left nowhere.
  const under = useRef<HTMLElement>(null);
  const place = view ? view.life : mode.at;
  const placed = useRef(place);
  useEffect(() => {
    if (placed.current !== place && document.activeElement === document.body)
      under.current?.focus({ preventScroll: true });
    placed.current = place;
  }, [place]);

  const home = () => setMode({ at: "plan" });
  const say = (problem: unknown) => setError(words.errors[codeOf(problem)] ?? words.errors.other);
  const act = (step?: Promise<PlanView>) => {
    setError(null);
    void step?.then(armed.follow).catch(say);
  };
  const start = (next: Keeper, first: PlanView) => {
    armed.start(next, first, text);
    home();
    setError(null);
  };
  const practise = async () => {
    setBusy(true);
    setError(null);
    try {
      start(localKeeper(), await localDesk().practise(plan));
    } catch (problem) {
      say(problem);
    } finally {
      setBusy(false);
    }
  };
  /** "All my ZEC" is a number that only the wallet knows. */
  const askNoir = async () => {
    setError(null);
    try {
      await noirAddress();
      const most = await noirMost();
      if (!most) throw new Refusal(most === 0 ? "wallet_empty" : "wallet_silent");
      // The sentence may have changed while the wallet was asking.
      opening.write((typed) => withAmount(typed, whole(most), price));
    } catch (problem) {
      say(problem instanceof Refusal ? problem : new Refusal("wallet_silent"));
    }
  };
  const openDay = async (day: Day) => {
    setError(null);
    try {
      const series = await file(`/days/${day}.json`);
      setPlayed("before");
      setMode({ at: "rehearsal", day, series });
    } catch (problem) {
      say(problem);
    }
  };
  const changeLocale = () => {
    const next = locale === "en" ? "vi" : "en";
    document.cookie = `locale=${next}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = next;
    setLocale(next);
    opening.translate(WORDS[next].example);
  };

  // An armed plan keeps its owner's words only while they still read as that very plan.
  const written = !view
    ? ""
    : means(armed.said, view.plan, view.reference, view.createdAt)
      ? armed.said
      : writeSentence(view.plan, locale);
  // Only a partner key gets sales onto NEAR's private ledger. A server plan cannot exist without one.
  const sealed = Boolean(market?.sealed || (market?.live && !view?.wallet));
  const kept = view ? !view.deposit && view.life !== "signing" && !keeper?.link : !market?.live;
  const hidden = outside && mode.at !== "rehearsal";
  const peeking = usePeek(!typing && !view && mode.at === "plan" && levels.length > 0);
  const covered = hidden || peeking;
  const real = view && !view.practice ? view.sales : [];

  const hint =
    typing || !(blocker || refused || blind) ? null : (
      <>
        {blocker
          ? words.problems[blocker]
          : refused
            ? words.refusedSize(formatZec(selling), selling < 1)
            : words.errors.no_price}{" "}
        {blocker === "no_amount" && hasNoir() && (
          <button className="link" onClick={() => void askNoir()}>
            {words.allInNoir}
          </button>
        )}
      </>
    );

  return (
    <main data-ready={price !== null || undefined}>
      <p className="spoken" role="status">
        {news}
      </p>
      <Header
        words={words}
        locale={locale}
        outside={mode.at === "rehearsal" || mode.at === "arm" ? null : covered}
        onOutside={setOutside}
        onLocale={changeLocale}
        onHome={() => {
          home();
          setOutside(false);
        }}
      />

      <section className="top" inert={hidden}>
        {view ? (
          <SentenceInput
            value={written}
            spans={readSentence(written, view.reference).spans}
            label={words.sentence}
            locked
            onChange={() => {}}
          />
        ) : (
          <SentenceInput
            value={text}
            spans={spans}
            label={words.sentence}
            room={typing ? words.example : undefined}
            locked={mode.at === "rehearsal" || mode.at === "arm"}
            onFocus={opening.takeOver}
            onChange={opening.write}
          />
        )}
        {covered && <Redacted />}
        {!view && mode.at !== "arm" && (
          // Out of sight its row stays, so that the chart does not jump.
          <div className="others" data-hidden={covered || mode.at !== "plan" || undefined}>
            {words.others.map(([name, sentence]) => (
              <button key={name} onClick={() => opening.write(sentence)}>
                {name}
              </button>
            ))}
            {peeking && <p className="peeked">{words.peeked}</p>}
          </div>
        )}
      </section>

      {mode.at === "rehearsal" && run ? (
        <RehearsalChart
          key={mode.day}
          run={run}
          zec={plan.amount ?? 1}
          at={mode.series.at}
          step={mode.series.step}
          name={words.dayNames[mode.day][0]}
          into={plan.into}
          words={words}
          onPart={setPlayed}
        />
      ) : at !== null ? (
        <PlanChart
          candles={candles}
          price={at}
          levels={levels}
          trace={armed.trace}
          old={blind && !view}
          worth={levels.length && shown.amount ? now : null}
          ends={ends}
          words={words}
          into={shown.into}
          outside={covered}
          secret={kept}
          compact={
            levels.length < 3 &&
            (mode.at === "arm" || Boolean(view?.sales.some((sale) => sale.stage === "ask")))
          }
          locked={view !== null || mode.at !== "plan"}
          onMove={move}
        />
      ) : (
        <div className="chart" />
      )}

      <section className="under" data-peeked={peeking || undefined} ref={under} tabIndex={-1}>
        {mode.at === "rehearsal" && run ? (
          <Verdict
            run={run}
            minutes={minutes}
            played={played}
            zec={plan.amount ?? 1}
            into={plan.into}
            words={words}
            onDays={() => setMode({ at: "days" })}
            onClose={home}
          />
        ) : hidden ? (
          <Outside
            words={words}
            sold={real.some((x) => x.stage !== "ask" || x.returned > 0)}
            practised={Boolean(view?.practice && view.sales.length)}
            told={real.some((x) => x.offer || x.stage !== "ask" || x.returned > 0)}
            sealed={sealed}
            kept={kept}
            into={shown.into}
            seen={traces(shown, view, levels, cost, kept)}
          />
        ) : view ? (
          <Running
            view={view}
            link={keeper?.link ?? null}
            market={market}
            cost={cost}
            words={words}
            error={error}
            pay={armed.pay}
            awake={awake}
            onStop={() => act(keeper?.stop())}
            onSell={() => act(keeper?.sell())}
            onDrill={() => act(localDesk().drill())}
            onNew={() => {
              armed.forget();
              setError(null);
            }}
          />
        ) : mode.at === "arm" ? (
          <Arm
            plan={plan}
            live={market?.live ?? false}
            words={words}
            onAmount={(zec) => opening.write(withAmount(text, zec, price))}
            onArmed={start}
            onBack={home}
          />
        ) : mode.at === "days" && price !== null ? (
          <Days
            plan={asDistances(plan, price)}
            cost={cost}
            minutes={minutes}
            error={error}
            words={words}
            onDay={(day) => void openDay(day)}
            onBack={home}
          />
        ) : (
          <Ready
            words={words}
            candles={year}
            past={past}
            typing={typing}
            cost={
              refused
                ? "–"
                : `${cost.toFixed(1)}%${seconds === null ? "" : `, ${words.minutes(Math.round(seconds / 60))}`}`
            }
            hint={hint}
            error={error}
            can={{
              rehearse: plan.exits.length > 0 && blocker !== "already_crossed",
              practise: !busy && !blockers.length && !blind,
              arm: !blockers.length && !refused && market !== null && !blind,
            }}
            onDays={() => {
              opening.takeOver();
              setMode({ at: "days" });
            }}
            onPractise={() => void practise()}
            onArm={() => {
              opening.takeOver();
              setMode({ at: "arm" });
            }}
          />
        )}
      </section>
    </main>
  );
}
