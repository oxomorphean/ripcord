"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { replayYear, type Candle } from "@/lib/backtest";
import { api, LEAST_QUOTE, roundSize, type RouteQuote } from "@/lib/client";
import { hardestSale } from "@/lib/engine";
import { beat, findKeeper, localDesk, localKeeper, type Keeper } from "@/lib/keeper";
import { problems, triggerPrice, whole } from "@/lib/plan";
import { chime } from "@/lib/chime";
import { Refusal } from "@/lib/refusal";
import { asDistances, rehearse } from "@/lib/rehearse";
import { means, readSentence, rewrite, withAmount, writeSentence } from "@/lib/sentence";
import { DAYS, merge, toCandles, type Day, type Series } from "@/lib/series";
import {
  needsPage,
  PRICE_MS,
  pace,
  traces,
  unsold,
  worth,
  type MarketView,
  type PlanView,
  type Traces,
} from "@/lib/view";
import { formatMoney, formatPrice, formatZec, WORDS, type Locale, type Words } from "@/lib/words";
import { hasNoir, noirAddress, noirMost } from "@/lib/noir";
import { Arm } from "./Arm";
import { useAwake } from "./Awake";
import { PlanChart, type ChartLevel, type Trace } from "./PlanChart";
import { RehearsalChart, type Played } from "./RehearsalChart";
import type { PayDesk } from "./Pay";
import { Running } from "./Running";
import { SentenceInput } from "./SentenceInput";
import { Year } from "./Year";

/** What a route usually keeps, until a live quote says otherwise. */
const USUAL_COST = 0.8;
const USUAL_SECONDS = 460;
const YEAR_HOURS = 365 * 24;
/** The words an armed plan was written in. They stay in this browser, like the plan. */
const SAID = "ripcord.words";

async function file<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return (await response.json()) as T;
}

type Mode =
  { at: "plan" } | { at: "arm" } | { at: "days" } | { at: "rehearsal"; day: Day; series: Series };

export function Ripcord({ initialLocale }: { initialLocale: Locale }) {
  const [locale, setLocale] = useState(initialLocale);
  const words = WORDS[locale];
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(true);
  const [market, setMarket] = useState<MarketView | null>(null);
  /** How many times in a row the server had no answer. */
  const [misses, setMisses] = useState(0);
  const [year, setYear] = useState<Candle[]>([]);
  const [recent, setRecent] = useState<Candle[]>([]);
  const [route, setRoute] = useState<RouteQuote | { refused: number } | null>(null);
  const [mode, setMode] = useState<Mode>({ at: "plan" });
  const [said, setSaid] = useState("");
  const [played, setPlayed] = useState<Played>("before");
  const [outside, setOutside] = useState(false);
  const [keeper, setKeeper] = useState<Keeper | null>(null);
  const [view, setView] = useState<PlanView | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const touched = useRef(false);

  const candles = useMemo(() => merge(year, recent), [year, recent]);
  const lastClose = candles.at(-1)?.[3] ?? null;
  const price = market?.price ?? lastClose;
  /** The last price known is only good for the picture. One lost answer is nothing yet. */
  const blind = misses >= 3 || market?.price === null;

  /* The page introduces itself by typing its own example: each word that is understood puts its part
     of the picture in place. The first touch hands the field over. */
  useEffect(() => {
    if (!typing || price === null) return;
    const full = words.example;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const done = setTimeout(() => {
        setText(full);
        setTyping(false);
      }, 0);
      return () => clearTimeout(done);
    }
    if (text === full) {
      const done = setTimeout(() => setTyping(false), 0);
      return () => clearTimeout(done);
    }
    const next = full.slice(0, text.length + 1);
    const pause = /[,.]$/.test(text) ? 320 : 34;
    const timer = setTimeout(() => {
      if (!touched.current) setText(full.startsWith(text) ? next : full.slice(0, 1));
    }, pause);
    return () => clearTimeout(timer);
  }, [typing, text, words.example, price]);

  const takeOver = useCallback(() => {
    if (touched.current) return;
    touched.current = true;
    setTyping(false);
    setText((now) => (now.length < words.example.length ? words.example : now));
  }, [words.example]);

  useEffect(() => {
    let gone = false;
    void file<Series>("/year.json")
      .then((series) => !gone && setYear(toCandles(series)))
      .catch(() => {});
    const load = () =>
      file<Series>("/api/recent")
        .then((series) => !gone && setRecent(toCandles(series)))
        .catch(() => {});
    void load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let gone = false;
    const poll = () => {
      if (document.visibilityState !== "visible") return;
      void api
        .market()
        .then((next) => {
          if (gone) return;
          setMarket(next);
          setMisses(0);
        })
        .catch(() => !gone && setMisses((known) => known + 1));
    };
    poll();
    const timer = setInterval(poll, PRICE_MS);
    // Opened in the background, it has no price yet when somebody comes to look.
    document.addEventListener("visibilitychange", poll);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  // A plan armed from this browser is found again after a reload.
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const known = findKeeper();
    if (!known) return;
    const find = () =>
      void known
        .read()
        .then((next) => {
          if (gone) return;
          touched.current = true;
          setTyping(false);
          setKeeper(known);
          setSaid(localStorage.getItem(SAID) ?? "");
          setView(next);
          setPoints(next.priceAt > next.createdAt ? [[next.priceAt, next.price]] : []);
        })
        .catch((problem) => {
          if (problem instanceof Refusal && problem.code === "not_found") known.forget();
          // Anything else passes, and a plan that does not show looks like a plan that is gone.
          else if (!gone) timer = setTimeout(find, 3_000);
        });
    find();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);

  const life = view?.life;
  const every = view ? pace(view) : 0;
  const lastAsk = useRef(0);
  const follow = useCallback((next: PlanView) => {
    setView(next);
    // A question cannot wait behind what everyone else sees.
    const ask = next.sales.findLast((sale) => sale.stage === "ask")?.firedAt ?? 0;
    if (ask > lastAsk.current) setOutside(false);
    lastAsk.current = Math.max(ask, lastAsk.current);
    setPoints((known) =>
      next.priceAt > (known.at(-1)?.[0] ?? next.createdAt)
        ? [...known.slice(-2_000), [next.priceAt, next.price]]
        : known,
    );
  }, []);
  useEffect(() => {
    if (!keeper || !every || life === "done" || life === "review") return;
    let gone = false;
    let busy = false;
    const stop = beat(every, () => {
      if (busy) return;
      busy = true;
      void keeper
        .read()
        .then((next) => !gone && follow(next))
        .catch(() => {})
        .finally(() => (busy = false));
    });
    return () => {
      gone = true;
      stop();
    };
  }, [keeper, life, every, follow]);

  /** One step of a sale from the wallet, shown as soon as it is written down. */
  const pay = useMemo<PayDesk>(() => {
    const shown = async (step: Promise<PlanView>) => {
      const next = await step;
      follow(next);
      return next;
    };
    return {
      offer: () => shown(localDesk().offer()),
      paid: (address, tx) => shown(localDesk().paid(address, tx)),
      unpaid: (address) => shown(localDesk().unpaid(address)),
      again: () => shown(localDesk().again()),
      less: (zec) => shown(localDesk().less(zec)),
      walletOpen: (open, byItself) => shown(localDesk().walletOpen(open, byItself)),
    };
  }, [follow]);

  const asking = view?.sales.some((sale) => sale.stage === "ask") ?? false;
  useEffect(() => {
    if (!asking || document.visibilityState === "visible") return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      // The words name no price or amount: a lock screen may show them to others.
      const note = new Notification("Ripcord", {
        body: words.keepOpenDone,
        requireInteraction: true,
      });
      note.onclick = () => window.focus();
      return () => note.close();
    } catch {
      // Chrome on Android only lets service workers do this. The tab's title still says it.
    }
  }, [asking, words]);

  // A level that breaks at night has to wake somebody up. The wallet may have opened by itself, so only
  // a touch says that its owner is here.
  const touchedAt = useRef(-Infinity);
  useEffect(() => {
    const here = () => void (touchedAt.current = Date.now());
    const signs = ["pointerdown", "keydown"] as const;
    signs.forEach((sign) => window.addEventListener(sign, here));
    return () => signs.forEach((sign) => window.removeEventListener(sign, here));
  }, []);
  const ringing = view?.sales.findLast((sale) => sale.stage === "ask")?.firedAt ?? null;
  useEffect(() => {
    if (ringing === null) return;
    chime();
    const lately = Date.now() - 60_000;
    const timer = setInterval(() => {
      if (touchedAt.current > lately) clearInterval(timer);
      else chime();
    }, 20_000);
    return () => clearInterval(timer);
  }, [ringing]);

  // The owner has often left by the time a swap is undone, and still holds ZEC that is falling.
  const undone = view?.sales.find(unsold)?.code ?? null;
  useEffect(() => {
    if (undone) chime();
  }, [undone]);

  // The tab itself says what happened, for when it sits in the background.
  const landed = view?.sales.findLast((sale) => sale.dollars !== null);
  const title = asking
    ? `● ${words.askTitle}`
    : undone
      ? `● ${words.errors[undone]}`
      : landed
        ? `${words.soldTitle} ${formatMoney(Number(landed.dollars))} ${view!.plan.into}`
        : view && life === "watching"
          ? `ZEC ${formatPrice(view.price)}`
          : null;
  useEffect(() => {
    document.title = title ? `${title} · Ripcord` : "Ripcord";
  }, [title]);

  const { plan, spans } = useMemo(() => readSentence(text, price), [text, price]);
  const selling = plan.amount ? hardestSale(plan) : 0;
  useEffect(() => {
    if (!selling) return;
    let gone = false;
    const timer = setTimeout(() => {
      // Far under what the route takes, so there is nothing to ask.
      if (roundSize(selling) < LEAST_QUOTE) return setRoute({ refused: selling });
      void api
        .quote(selling, plan.into)
        .then((quote) => !gone && setRoute(quote))
        .catch((problem) => {
          if (!gone && problem instanceof Refusal && problem.code === "route_refused")
            setRoute({ refused: selling });
        });
    }, 600);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [selling, plan.into]);

  const cost = route && "cost" in route ? route.cost : USUAL_COST;
  /** NEAR said no to a sale of this size. */
  const refused = route !== null && "refused" in route && route.refused === selling;
  const shown = view?.plan ?? plan;
  const at = view?.price ?? price;
  const levels: ChartLevel[] = useMemo(() => {
    if (at === null) return [];
    const kept = 1 - cost / 100;
    // Selling by hand takes everything, so the exits it left behind have nothing to say.
    const cord = view?.sales.find((sale) => sale.manual);
    return shown.exits
      .map((exit, index) => {
        const sale = view?.sales.find((sold) => sold.exit === index);
        // Sold by hand, the money stands where it was sold and not at the level that never broke.
        const level = sale?.manual ? sale.price : (view?.levels[index] ?? triggerPrice(exit, at));
        const held = view ? Number(view.zec) || (shown.amount ?? 0) : shown.amount;
        return {
          index,
          side: exit.side,
          price: level,
          trailing: exit.trailing,
          distance: (level / (view ? (exit.trailing ? view.peak : view.reference) : at) - 1) * 100,
          dollars: sale
            ? unsold(sale)
              ? null
              : worth(sale, cost)
            : held
              ? held * (exit.share / 100) * level * kept
              : null,
          fired: sale && {
            at: sale.firedAt,
            price: sale.price,
            manual: sale.manual,
            back: unsold(sale),
            name: sale.dollars
              ? words.steps.sold
              : unsold(sale)
                ? words.errors[sale.code!]
                : sale.manual
                  ? words.byHand
                  : words.steps.crossed,
          },
        };
      })
      .filter((level) => !cord || level.fired);
  }, [shown, at, view, cost, words]);

  /* A drill moves only this plan's price; the header keeps showing the real one. */
  const trace: Trace | null = useMemo(
    () =>
      view
        ? {
            since: view.createdAt,
            armed: view.life !== "signing" && view.life !== "funding",
            points: [[view.createdAt, view.reference], ...points],
          }
        : null,
    [view, points],
  );

  const now = at === null ? 0 : traces(shown, null, [], 0, true).zec * at * (1 - cost / 100);
  const DAY = 86_400_000;
  // The newest candle stands for today, as rendering must not read the clock.
  const today = candles.at(-1)?.[0];
  const ends = view
    ? view.life === "watching"
      ? view.expiresAt
      : null
    : today && plan.exits.length
      ? today + plan.days * DAY
      : null;

  const past = useMemo(() => {
    if (!candles.length || price === null || !plan.exits.length) return null;
    return replayYear(asDistances(plan, price), candles.slice(-YEAR_HOURS));
  }, [candles, plan, price]);

  const blockers = price === null ? [] : problems(plan, price);
  const [blocker] = blockers;

  // The watcher's ZEC is already where it is sold. From a wallet it has to cross the Zcash chain.
  const usual = route && "seconds" in route ? route.seconds : USUAL_SECONDS;
  const minutes = market?.live ? 0 : Math.ceil(usual / 60);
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
    takeOver();
    const span = spans.find((s) => s.kind === "level" && s.exit === level.index);
    if (!span) return;
    const exit = plan.exits[level.index];
    const value =
      exit.level.unit === "percent"
        ? Math.max(0.5, Math.round(Math.abs(to / price - 1) * 200) / 2)
        : Math.round(to / (price > 500 ? 5 : 1)) * (price > 500 ? 5 : 1);
    setText(rewrite(text, span, value));
  };

  const keep = (next: Keeper, first: PlanView) => {
    setKeeper(next);
    setView(first);
    setSaid(text);
    localStorage.setItem(SAID, text);
    setPoints([]);
    setMode({ at: "plan" });
    setError(null);
  };
  const say = (problem: unknown) =>
    setError(
      words.errors[problem instanceof Refusal ? problem.code : "other"] ?? words.errors.other,
    );

  const act = (step?: Promise<PlanView>) => {
    setError(null);
    void step?.then(follow).catch(say);
  };

  const practise = async () => {
    setBusy(true);
    setError(null);
    try {
      keep(localKeeper(), await localDesk().practise(plan));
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
      takeOver();
      // The sentence may have changed while the wallet was asking.
      setText((now) => withAmount(now, whole(most), price));
    } catch (problem) {
      say(problem instanceof Refusal ? problem : new Refusal("wallet_silent"));
    }
  };
  const openDay = async (day: Day) => {
    try {
      const series = await file<Series>(`/days/${day}.json`);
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
    if (!touched.current || text === words.example) setText(WORDS[next].example);
  };

  const running = view !== null;
  const awake = useAwake(view !== null && needsPage(view));
  // An armed plan keeps its owner's words only while they still read as that very plan.
  const written = !view
    ? ""
    : means(said, view.plan, view.reference, view.createdAt)
      ? said
      : writeSentence(view.plan, locale);
  // Only a partner key gets sales onto NEAR's private ledger. A server plan cannot exist without one.
  const sealed = Boolean(market?.sealed || (market?.live && !view?.wallet));
  const kept = view ? !view.deposit && view.life !== "signing" && !keeper?.link : !market?.live;
  const hidden = outside && mode.at !== "rehearsal";

  return (
    <main data-ready={price !== null || undefined}>
      <p className="spoken" role="status">
        {(asking || undone || landed) && title}
      </p>
      <header>
        <button
          className="brand"
          onClick={() => {
            setMode({ at: "plan" });
            setOutside(false);
          }}
        >
          <Mark /> Ripcord
        </button>
        <div className="header-side">
          {mode.at !== "rehearsal" && mode.at !== "arm" && (
            <div className="viewer" role="group" aria-label={words.view}>
              <button aria-pressed={!outside} onClick={() => setOutside(false)}>
                {words.you}
              </button>
              <button aria-pressed={outside} onClick={() => setOutside(true)}>
                {words.outside}
              </button>
            </div>
          )}
          <button
            className="locale"
            onClick={changeLocale}
            lang={locale === "en" ? "vi" : "en"}
            aria-label={locale === "en" ? "Tiếng Việt (VI)" : "English (EN)"}
          >
            {locale === "en" ? "VI" : "EN"}
          </button>
        </div>
      </header>

      <section className="top" inert={hidden}>
        {running ? (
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
            onFocus={takeOver}
            onChange={(next) => {
              touched.current = true;
              setTyping(false);
              setText(next);
            }}
          />
        )}
        {hidden && <Redacted length={text.length} />}
        {!running && mode.at === "plan" && (
          <div className="others" data-hidden={hidden || undefined}>
            {words.others.map(([name, sentence]) => (
              <button
                key={name}
                onClick={() => {
                  touched.current = true;
                  setTyping(false);
                  setText(sentence);
                }}
              >
                {name}
              </button>
            ))}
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
          words={words}
          onPart={setPlayed}
        />
      ) : at !== null ? (
        <PlanChart
          candles={candles}
          price={at}
          levels={levels}
          trace={trace}
          old={blind && !running}
          worth={levels.length && shown.amount ? now : null}
          ends={ends}
          words={words}
          into={shown.into}
          outside={hidden}
          locked={running || mode.at !== "plan"}
          onMove={move}
        />
      ) : (
        <div className="chart" />
      )}

      <section className="under">
        {mode.at === "rehearsal" && run ? (
          <Verdict
            run={run}
            minutes={minutes}
            played={played}
            zec={plan.amount ?? 1}
            into={plan.into}
            words={words}
            onDays={() => setMode({ at: "days" })}
            onClose={() => setMode({ at: "plan" })}
          />
        ) : hidden ? (
          <Outside
            words={words}
            sold={
              !view?.practice &&
              (view?.sales.some((x) => x.stage !== "ask" || x.returned > 0) ?? false)
            }
            told={
              !view?.practice &&
              (view?.sales.some((x) => x.offer || x.stage !== "ask" || x.returned > 0) ?? false)
            }
            sealed={sealed}
            kept={kept}
            into={shown.into}
            seen={traces(shown, view, levels, cost, kept)}
          />
        ) : running ? (
          <Running
            view={view}
            link={keeper?.link ?? null}
            market={market}
            cost={cost}
            words={words}
            error={error}
            pay={pay}
            awake={awake}
            onStop={() => act(keeper?.stop())}
            onSell={() => act(keeper?.sell())}
            onDrill={() => act(localDesk().drill())}
            onNew={() => {
              keeper?.forget();
              localStorage.removeItem(SAID);
              setKeeper(null);
              setView(null);
              setError(null);
            }}
          />
        ) : mode.at === "arm" ? (
          <Arm
            plan={plan}
            live={market?.live ?? false}
            words={words}
            onAmount={(zec) => setText(withAmount(text, zec, price))}
            onArmed={keep}
            onBack={() => setMode({ at: "plan" })}
          />
        ) : mode.at === "days" ? (
          <div className="days">
            {DAYS.map((day) => (
              <button key={day} onClick={() => void openDay(day)}>
                <b>{words.dayNames[day][0]}</b>
                <span>{words.dayNames[day][1]}</span>
              </button>
            ))}
            <button className="quiet" onClick={() => setMode({ at: "plan" })}>
              {words.back}
            </button>
          </div>
        ) : (
          <>
            <dl className="facts">
              {(past || typing) && (
                // Unseen until it is counted, but its place is kept.
                <div className="with-year" data-later={!past || undefined}>
                  {past && (
                    <Year candles={candles.slice(-YEAR_HOURS)} past={past} label={words.touched} />
                  )}
                  <div>
                    <dt>{words.touched}</dt>
                    <dd>{words.touchedBody(past?.exits.length ?? 1, past?.returned ?? 1)}</dd>
                  </div>
                </div>
              )}
              <div>
                <dt>{words.cost}</dt>
                <dd>
                  {refused
                    ? "–"
                    : `${cost.toFixed(1)}%${route && "seconds" in route ? `, ${words.minutes(Math.round(route.seconds / 60))}` : ""}`}
                </dd>
              </div>
            </dl>
            <div className="go">
              {(error || ((blocker || refused || blind) && !typing)) && (
                <p className={error ? "error" : "hint"} role={error ? "alert" : undefined}>
                  {error ??
                    (blocker
                      ? words.problems[blocker]
                      : refused
                        ? words.refusedSize(formatZec(selling), selling < 1)
                        : words.errors.no_price)}{" "}
                  {blocker === "no_amount" && hasNoir() && (
                    <button className="link" onClick={() => void askNoir()}>
                      {words.allInNoir}
                    </button>
                  )}
                </p>
              )}
              <div className="actions">
                <button
                  className="quiet"
                  disabled={!plan.exits.length || blocker === "already_crossed"}
                  onClick={() => {
                    takeOver();
                    setMode({ at: "days" });
                  }}
                >
                  {words.rehearse}
                </button>
                <button
                  className="quiet"
                  disabled={busy || blockers.length > 0 || blind}
                  onClick={() => void practise()}
                >
                  {words.practise}
                </button>
                <button
                  className="solid"
                  disabled={blockers.length > 0 || refused || !market || blind}
                  onClick={() => {
                    takeOver();
                    setMode({ at: "arm" });
                  }}
                >
                  {words.arm}
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function Mark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M2.5 11a9.5 9.5 0 0 1 19 0Z" fill="var(--gold)" />
      <path
        d="M2.5 11 12 21.5 21.5 11M12 11v10.5"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Redacted({ length }: { length: number }) {
  // Fixed widths: the bars must not give away how long the real words are.
  const widths = length ? [3.2, 5.4, 2.6, 4.4, 6.2, 3] : [];
  return (
    <div className="redacted" aria-hidden="true">
      {widths.map((width, i) => (
        <i key={i} style={{ width: `${width}em` }} />
      ))}
    </div>
  );
}

function Outside({
  words,
  seen,
  into,
  sealed,
  kept,
  sold,
  told,
}: {
  words: Words;
  seen: Traces;
  into: string;
  sealed: boolean;
  /** The plan is only in this browser, so not even the server can read it. */
  kept: boolean;
  sold: boolean;
  /** This server was asked for a one-time address, so it knows of the sale. */
  told: boolean;
}) {
  const zec = seen.zec ? formatZec(seen.zec) : "…";
  const dollars = seen.dollars === null ? into : `${formatMoney(seen.dollars)} ${into}`;
  return (
    <div className="outside">
      <h2>{sold ? words.outsideTitle : kept ? words.outsideBefore : words.outsideFunded}</h2>
      <dl>
        {words.outsideRows(seen, zec, dollars, sealed).map(([where, what, how], i) => (
          <div key={where} data-nowhere={i === 2 || undefined}>
            <dt>{where}</dt>
            <dd>
              {what ? <b>{what}</b> : i === 2 && <i aria-hidden="true" />} {how}
            </dd>
          </div>
        ))}
      </dl>
      <p>{words.outsideNote(sealed, kept, told)}</p>
    </div>
  );
}

function Verdict({
  run,
  minutes,
  played,
  zec,
  into,
  words,
  onDays,
  onClose,
}: {
  run: NonNullable<ReturnType<typeof rehearse>>;
  /** From the broken level to the sale. */
  minutes: number;
  /** How far the day has played: the answer is not given away before it happens. */
  played: Played;
  zec: number;
  into: string;
  words: Words;
  onDays: () => void;
  onClose: () => void;
}) {
  const first = run.exits[0];
  const after = first ? Math.min(...run.closes.slice(first.bar)) : null;
  const gain = (run.end.value - run.end.price) * zec;
  const under = run.levels.some((row, bar) =>
    row.some((level) => level !== null && run.closes[bar] < level),
  );
  return (
    <>
      <dl className="facts">
        {first && after !== null ? (
          <>
            <div data-later={played === "before" || undefined}>
              <dt>{words.outAt}</dt>
              <dd>
                {formatPrice(first.price)}{" "}
                {words.outAfter(Math.floor(first.bar / 60), first.bar % 60)}
              </dd>
            </div>
            <div data-later={played !== "end" || undefined}>
              <dt>{words.lowest}</dt>
              <dd>{formatPrice(after)}</dd>
            </div>
            <div
              data-later={played !== "end" || undefined}
              data-tone={gain >= 0 ? "gold" : undefined}
            >
              <dt>{words.versusHold}</dt>
              <dd>
                {gain >= 0 ? "+" : "−"}
                {formatMoney(Math.abs(gain))} {into}
              </dd>
            </div>
          </>
        ) : (
          <div data-later={played !== "end" || undefined}>
            <dt>{words.noExit}</dt>
            <dd>
              {run.undone
                ? words.undone
                : under
                  ? words.flash
                  : `${words.dayEnd}: ${formatPrice(run.end.price)}`}
            </dd>
          </div>
        )}
      </dl>
      <div className="go">
        <p className="hint">{words.replay(minutes)}</p>
        <div className="actions">
          <button className="quiet" onClick={onDays}>
            {words.another}
          </button>
          <button className="solid" onClick={onClose}>
            {words.close}
          </button>
        </div>
      </div>
    </>
  );
}
