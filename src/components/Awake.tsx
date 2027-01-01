"use client";

import { useEffect, useState } from "react";
import type { Words } from "@/lib/words";

/** Browsers keep a page silent until somebody has touched it, also after a restart. */
export function Ringable({ words }: { words: Words }) {
  const [silent, setSilent] = useState(() => navigator.userActivation?.hasBeenActive === false);
  useEffect(() => {
    if (!silent) return;
    const heard = () => setSilent(false);
    const signs = ["pointerup", "keydown"] as const;
    signs.forEach((sign) => window.addEventListener(sign, heard));
    return () => signs.forEach((sign) => window.removeEventListener(sign, heard));
  }, [silent]);
  return silent && <b>{words.touchToRing}</b>;
}

/**
 * Chrome turns off tabs that nobody has looked at for hours, and with them the watch. It leaves alone
 * the pinned ones and those that may send notifications (support.google.com/chrome/answer/12929150).
 */
export function Dozing({ words }: { words: Words }) {
  const [may, setMay] = useState(() =>
    "Notification" in window ? Notification.permission : "granted",
  );
  useEffect(() => {
    // Arming asks for it too, and that answer comes after this has appeared.
    let status: PermissionStatus | null = null;
    let gone = false;
    const look = () => setMay(Notification.permission);
    void navigator.permissions
      ?.query({ name: "notifications" })
      .then((found) => {
        if (gone) return;
        status = found;
        status.addEventListener("change", look);
      })
      .catch(() => {});
    return () => {
      gone = true;
      status?.removeEventListener("change", look);
    };
  }, []);
  if (may === "granted") return null;
  return (
    <>
      · {may === "denied" ? words.pinTab : words.mayDoze}{" "}
      {may === "default" && (
        <button
          className="link"
          onClick={() => void Notification.requestPermission().then(setMay, () => {})}
        >
          {words.allowNotes}
        </button>
      )}
    </>
  );
}

/**
 * A plan kept in this browser stops watching when the device sleeps, so its owner can keep the screen
 * on. That lasts for as long as the plan needs this page, whatever the page shows meanwhile.
 */
export function useAwake(needed: boolean) {
  const [on, setOn] = useState(false);
  const wanted = on && needed;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    let lock: WakeLockSentinel | null = null;
    const hold = async () => {
      // The browser lets go of it whenever the page is hidden.
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (gone) void next.release();
        else lock = next;
      } catch {
        // A low battery can refuse it. Saying it is on would be wrong.
        if (!gone) setOn(false);
      }
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [wanted]);
  return { on, set: setOn };
}

export function Awake({ on, set, words }: ReturnType<typeof useAwake> & { words: Words }) {
  if (!("wakeLock" in navigator)) return null;
  return (
    <button className="link" aria-pressed={on} onClick={() => set(!on)}>
      {on ? words.awake : words.keepAwake}
    </button>
  );
}
