import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The sentence. The page introduces itself by typing its own example: each word that is understood
 * puts its part of the picture in place. The first touch hands the field over.
 */
export function useOpening(example: string, ready: boolean) {
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(true);
  const touched = useRef(false);

  useEffect(() => {
    if (!typing || !ready) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const done = setTimeout(() => {
        setText(example);
        setTyping(false);
      }, 0);
      return () => clearTimeout(done);
    }
    if (text === example) {
      const done = setTimeout(() => setTyping(false), 0);
      return () => clearTimeout(done);
    }
    const pause = /[,.]$/.test(text) ? 320 : 34;
    const timer = setTimeout(() => {
      if (touched.current) return;
      setText(example.slice(0, example.startsWith(text) ? text.length + 1 : 1));
    }, pause);
    return () => clearTimeout(timer);
  }, [typing, text, example, ready]);

  const write = useCallback((next: string | ((now: string) => string)) => {
    touched.current = true;
    setTyping(false);
    setText(next);
  }, []);
  /** The example is finished at once, and is the owner's to change. */
  const takeOver = useCallback(() => {
    if (!touched.current) write((now) => (now.length < example.length ? example : now));
  }, [example, write]);
  /** Another language has another example. What the owner wrote stays. */
  const translate = (next: string) => {
    if (!touched.current || text === example) setText(next);
  };

  return { text, typing, write, takeOver, translate };
}
