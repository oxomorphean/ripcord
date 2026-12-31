"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { replayYear, type Candle } from "@/lib/backtest";
import { api, CallError, type Ticket } from "@/lib/client";
import { problems, triggerPrice } from "@/lib/plan";
import { asDistances, rehearse } from "@/lib/rehearse";
import { readSentence, rewrite, writeSentence } from "@/lib/sentence";
import { DAYS, merge, toCandles, type Day, type Series } from "@/lib/series";
import type { MarketView, PlanView } from "@/lib/view";
import { formatMoney, formatPrice, formatZec, WORDS, type Locale, type Words } from "@/lib/words";
import { Arm } from "./Arm";
import { PlanChart, type ChartLevel, type Trace } from "./PlanChart";
import { RehearsalChart } from "./RehearsalChart";
import { Running } from "./Running";
import { SentenceInput } from "./SentenceInput";

/** What a route usually keeps, until a live quote says otherwise. */
const USUAL_COST = 0.8;
const TICKET = "ripcord.plan";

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
  const [year, setYear] = useState<Candle[]>([]);
  const [recent, setRecent] = useState<Candle[]>([]);
  const [route, setRoute] = useState<{ cost: number } | null>(null);
  const [mode, setMode] = useState<Mode>({ at: "plan" });
  const [outside, setOutside] = useState(false);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [view, setView] = useState<PlanView | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const touched = useRef(false);

  const candles = useMemo(() => merge(year, recent), [year, recent]);
  const lastClose = candles.at(-1)?.[3] ?? null;
  const price = market?.price ?? lastClose;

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
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === "visible")
        await api
          .market()
          .then((next) => !gone && setMarket(next))
          .catch(() => {});
      if (!gone) timer = setTimeout(poll, 5_000);
    };
    void poll();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);

  // A plan armed from this browser is found again after a reload.
  useEffect(() => {
    let gone = false;
    // A private link carries the plan after the #, which browsers never send to a server.
    const [, id, token] = /^#plan=([\w-]{10,40})\.([\w-]{20,100})$/.exec(location.hash) ?? [];
    if (id) {
      localStorage.setItem(TICKET, JSON.stringify({ id, token }));
      history.replaceState(null, "", location.pathname);
    }
    const saved = localStorage.getItem(TICKET);
    if (!saved) return;
    try {
      const known = JSON.parse(saved) as Ticket;
      void api
        .read(known)
        .then((next) => {
          if (gone) return;
          touched.current = true;
          setTyping(false);
          setTicket(known);
          setView(next);
          setPoints(next.priceAt > next.createdAt ? [[next.priceAt, next.price]] : []);
        })
        .catch((problem) => {
          if (problem instanceof CallError && problem.code === "not_found")
            localStorage.removeItem(TICKET);
        });
    } catch {
      localStorage.removeItem(TICKET);
    }
    return () => {
      gone = true;
    };
  }, []);

  const life = view?.life;
  const quick = view?.drill ?? false;
  const follow = useCallback((next: PlanView) => {
    setView(next);
    setPoints((known) =>
      next.priceAt > (known.at(-1)?.[0] ?? next.createdAt)
        ? [...known.slice(-2_000), [next.priceAt, next.price]]
        : known,
    );
  }, []);
  useEffect(() => {
    if (!ticket || life === "done" || life === "review") return;
    let gone = false;
    const timer = setInterval(
      () => {
        void api
          .read(ticket)
          .then((next) => !gone && follow(next))
          .catch(() => {});
      },
      quick ? 1_000 : 2_500,
    );
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [ticket, life, quick, follow]);

  const offer = useCallback(async () => {
    const next = await api.offer(ticket!);
    follow(next);
    return next;
  }, [ticket, follow]);
  const paid = useCallback(
    async (tx: string | null) => {
      const next = await api.paid(ticket!, tx);
      follow(next);
      return next;
    },
    [ticket, follow],
  );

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

  // The tab itself says what happened, for when it sits in the background.
  const landed = view?.sales.findLast((sale) => sale.dollars !== null);
  const title = asking
    ? `● ${words.askTitle}`
    : landed
      ? `${words.soldTitle} ${formatMoney(Number(landed.dollars))} ${view!.plan.into}`
      : view && life === "watching"
        ? `ZEC ${formatPrice(view.price)}`
        : null;
  useEffect(() => {
    document.title = title ? `${title} · Ripcord` : "Ripcord";
  }, [title]);

  const { plan, spans } = useMemo(() => readSentence(text, price), [text, price]);
  const amount = plan.amount;
  useEffect(() => {
    if (!amount || amount < 0.001) return;
    let gone = false;
    const timer = setTimeout(() => {
      void api
        .quote(amount, plan.into)
        .then((quote) => !gone && setRoute(quote))
        .catch(() => {});
    }, 600);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [amount, plan.into]);

  const cost = route?.cost ?? USUAL_COST;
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
            ? Number(sale.dollars ?? sale.offer?.dollars ?? Number(sale.zec) * sale.price * kept)
            : held
              ? held * (exit.share / 100) * level * kept
              : null,
          fired: sale && {
            at: sale.firedAt,
            price: sale.price,
            manual: sale.manual,
            name: sale.dollars
              ? words.steps.sold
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

  const past = useMemo(() => {
    if (!candles.length || price === null || !plan.exits.length) return null;
    return replayYear(asDistances(plan, price), candles);
  }, [candles, plan, price]);

  const blockers = price === null ? [] : problems(plan, price);
  const [blocker] = blockers;

  const run = useMemo(
    () =>
      mode.at === "rehearsal" && price !== null
        ? rehearse(asDistances(plan, price), mode.series, cost)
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

  const keep = (next: Ticket, first: PlanView) => {
    localStorage.setItem(TICKET, JSON.stringify(next));
    setTicket(next);
    setView(first);
    setPoints([]);
    setMode({ at: "plan" });
    setError(null);
  };
  const say = (problem: unknown) =>
    setError(
      words.errors[problem instanceof CallError ? problem.code : "other"] ?? words.errors.other,
    );

  const practise = async () => {
    setBusy(true);
    setError(null);
    try {
      const armed = await api.practise(plan);
      keep({ id: armed.view.id, token: armed.token }, armed.view);
    } catch (problem) {
      say(problem);
    } finally {
      setBusy(false);
    }
  };
  const openDay = async (day: Day) => {
    try {
      const series = await file<Series>(`/days/${day}.json`);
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
  // The words of an armed plan come from the plan itself, not from what was typed.
  const written = view ? writeSentence(view.plan, locale) : "";
  const hidden = outside && mode.at !== "rehearsal";

  return (
    <main data-ready={price !== null || undefined}>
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
          {price !== null && (
            <span className="ticker">
              ZEC <b>{formatPrice(price)}</b>
            </span>
          )}
          <button className="locale" onClick={changeLocale} lang={locale === "en" ? "vi" : "en"}>
            {locale === "en" ? "Tiếng Việt" : "English"}
          </button>
        </div>
      </header>

      <section className="top">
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
          words={words}
        />
      ) : at !== null ? (
        <PlanChart
          candles={candles}
          price={at}
          levels={levels}
          trace={trace}
          words={words}
          into={shown.into}
          outside={hidden}
          locked={running || mode.at !== "plan"}
          onMove={move}
        />
      ) : (
        <div className="chart waiting" />
      )}

      <section className="under">
        {mode.at === "rehearsal" && run ? (
          <Verdict
            run={run}
            zec={plan.amount ?? 1}
            into={plan.into}
            words={words}
            onDays={() => setMode({ at: "days" })}
            onClose={() => setMode({ at: "plan" })}
          />
        ) : hidden ? (
          <Outside
            words={words}
            sealed={
              view
                ? !view.wallet || Boolean(market?.sealed)
                : Boolean(market?.live || market?.sealed)
            }
            zec={shown.amount ? formatZec(shown.amount) : "…"}
            dollars={
              levels[0]?.dollars
                ? `${formatMoney(levels.filter((l) => l.side === levels[0].side).reduce((sum, l) => sum + (l.dollars ?? 0), 0))} ${shown.into}`
                : shown.into
            }
          />
        ) : running ? (
          <Running
            view={view}
            link={ticket ? `${location.origin}/#plan=${ticket.id}.${ticket.token}` : ""}
            market={market}
            words={words}
            error={error}
            onStop={() => {
              if (ticket) void api.stop(ticket).then(follow).catch(say);
            }}
            onDrill={() => {
              if (ticket) void api.drill(ticket).then(follow).catch(say);
            }}
            onSell={() => {
              if (ticket) void api.sell(ticket).then(follow).catch(say);
            }}
            onOffer={offer}
            onPaid={paid}
            onNew={() => {
              localStorage.removeItem(TICKET);
              setTicket(null);
              setView(null);
              setError(null);
            }}
          />
        ) : mode.at === "arm" ? (
          <Arm
            plan={plan}
            live={market?.live ?? false}
            words={words}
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
              {past && (
                <div>
                  <dt>{words.touched}</dt>
                  <dd>{words.touchedBody(past.exits.length, past.returned)}</dd>
                </div>
              )}
              <div>
                <dt>{words.cost}</dt>
                <dd>{cost.toFixed(1)}%</dd>
              </div>
              <div>
                <dt>{words.watchedFor}</dt>
                <dd>{words.days(plan.days)}</dd>
              </div>
            </dl>
            <div className="go">
              {(error || (blocker && !typing)) && (
                <p className={error ? "error" : "hint"} role={error ? "alert" : undefined}>
                  {error ?? words.problems[blocker]}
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
                  disabled={busy || blockers.length > 0 || !market?.watching}
                  onClick={() => void practise()}
                >
                  {words.practise}
                </button>
                <button
                  className="solid"
                  disabled={blockers.length > 0 || !market?.watching}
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

      {mode.at !== "rehearsal" && mode.at !== "arm" && (
        <footer>
          <div className="viewer" role="group" aria-label={words.view}>
            <button aria-pressed={!outside} onClick={() => setOutside(false)}>
              {words.you}
            </button>
            <button aria-pressed={outside} onClick={() => setOutside(true)}>
              {words.outside}
            </button>
          </div>
          {market && !market.watching && !running && <p>{words.notWatching}</p>}
        </footer>
      )}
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
  zec,
  dollars,
  sealed,
}: {
  words: Words;
  zec: string;
  dollars: string;
  sealed: boolean;
}) {
  return (
    <div className="outside">
      <h2>{words.outsideTitle}</h2>
      <dl>
        {words.outsideRows(zec, dollars, sealed).map(([where, what], i) => (
          <div key={where} data-nowhere={i === 2 || undefined}>
            <dt>{where}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <p>{words.outsideNote(sealed)}</p>
    </div>
  );
}

function Verdict({
  run,
  zec,
  into,
  words,
  onDays,
  onClose,
}: {
  run: NonNullable<ReturnType<typeof rehearse>>;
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
            <div>
              <dt>{words.outAt}</dt>
              <dd>
                {formatPrice(first.price)}{" "}
                {words.outAfter(Math.floor(first.bar / 60), first.bar % 60)}
              </dd>
            </div>
            <div>
              <dt>{words.lowest}</dt>
              <dd>{formatPrice(after)}</dd>
            </div>
            <div data-tone={gain >= 0 ? "gold" : undefined}>
              <dt>{words.versusHold}</dt>
              <dd>
                {gain >= 0 ? "+" : "−"}
                {formatMoney(Math.abs(gain))} {into}
              </dd>
            </div>
          </>
        ) : (
          <div>
            <dt>{words.noExit}</dt>
            <dd>{under ? words.flash : `${words.dayEnd}: ${formatPrice(run.end.price)}`}</dd>
          </div>
        )}
      </dl>
      <div className="go">
        <p className="hint">{words.replay}</p>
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
