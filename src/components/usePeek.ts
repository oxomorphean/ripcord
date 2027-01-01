import { useEffect, useRef, useState } from "react";

const SIGNS = ["pointerdown", "keydown", "focusin", "wheel"] as const;

/**
 * Once the page has written its own example it shows, for a moment, what everyone else sees of it.
 * Whoever has touched anything by then, or wants no motion, sees none of this.
 */
export function usePeek(ready: boolean): boolean {
  const [peeking, setPeeking] = useState(false);
  const over = useRef(false);
  useEffect(() => {
    const stop = () => {
      over.current = true;
      setPeeking(false);
    };
    for (const sign of SIGNS) window.addEventListener(sign, stop, { passive: true });
    return () => SIGNS.forEach((sign) => window.removeEventListener(sign, stop));
  }, []);
  useEffect(() => {
    if (!ready || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const show = setTimeout(() => setPeeking(!over.current), 1_000);
    const hide = setTimeout(() => {
      over.current = true;
      setPeeking(false);
    }, 2_800);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [ready]);
  return ready && peeking;
}
