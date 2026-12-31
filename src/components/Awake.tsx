"use client";

import { useEffect, useState } from "react";
import type { Words } from "@/lib/words";

/** A plan kept in this browser stops watching when the device sleeps, so the owner can keep it up. */
export function Awake({ words }: { words: Words }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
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
  }, [on]);
  if (!("wakeLock" in navigator)) return null;
  return (
    <button className="link" aria-pressed={on} onClick={() => setOn(!on)}>
      {on ? words.awake : words.keepAwake}
    </button>
  );
}
