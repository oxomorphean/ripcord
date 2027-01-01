import { useEffect, useRef } from "react";
import { chime } from "@/lib/chime";
import { unsold, type PlanView } from "@/lib/view";
import { formatMoney, formatPrice, type Words } from "@/lib/words";

/**
 * Calls the owner back to a page that may be behind other tabs or in a dark room: a notification, a
 * bell and the tab's own title. Returns the news in words, or null when there is none.
 */
export function useAlarm(view: PlanView | null, words: Words): string | null {
  const ringing = view?.sales.findLast((sale) => sale.stage === "ask")?.firedAt ?? null;
  const asking = ringing !== null;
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

  const landed = view?.sales.findLast((sale) => sale.dollars !== null);
  const news = asking
    ? `● ${words.askTitle}`
    : undone
      ? `● ${words.errors[undone]}`
      : landed
        ? `${words.soldTitle} ${formatMoney(Number(landed.dollars))} ${view!.plan.into}`
        : null;
  const title = news ?? (view?.life === "watching" ? `ZEC ${formatPrice(view.price)}` : null);
  useEffect(() => {
    document.title = title ? `${title} · Ripcord` : "Ripcord";
  }, [title]);

  return news;
}
